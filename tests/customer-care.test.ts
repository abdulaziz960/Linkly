import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sent: Array<{ to: string; text: string }> = [];
let windowExpired = false;
vi.mock("../lib/whatsapp-send", async (original) => ({
  ...(await original<typeof import("../lib/whatsapp-send")>()),
  isWhatsAppReplyWindowExpired: async () => windowExpired,
  sendWhatsAppTextMessage: async (input: { to: string; text: string }) => {
    sent.push({ to: input.to, text: input.text });
    return { ok: true };
  }
}));
vi.mock("../lib/plan-access-server", () => ({ catalogExtraBlockedMessage: async () => "" }));
vi.mock("../lib/push-notifications", () => ({ notifyTenant: async () => undefined }));

const testDbPath = join(process.cwd(), "tests", ".tmp-customer-care.db");

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  process.env.DATABASE_URL = `file:${testDbPath}`;
  process.env.AUTH_SECRET = "test-auth-secret-with-at-least-32-characters";
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
  const { ensureCatalogSchema } = await import("../lib/catalog-schema");
  await ensureCatalogSchema();
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

// Wednesday 2026-03-18, 16:00 Saudi time.
const NOW = new Date("2026-03-18T13:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

async function order(tenantId: string, phone: string, at: string, total = 50, name = "سارة") {
  const { prisma } = await import("../lib/prisma");
  await prisma.catalogOrder.create({ data: { id: `o-${Math.random()}`, tenantId, conversationId: "", customerName: name, customerPhone: phone, productId: "p1", productName: "لاتيه", unitPrice: total, quantity: 1, total, currency: "SAR", status: "paid", createdAt: at, updatedAt: at } });
}

describe("customer insights", () => {
  it("classifies customers and finds what they like", async () => {
    const { buildInsights } = await import("../lib/customer-insights");
    const rows = (phone: string, days: number[]) => days.map((day) => ({ phone, name: "x", total: 40, at: daysAgo(day), items: [{ name: "لاتيه", quantity: 2 }, { name: "كوكيز", quantity: 1 }] }));
    const result = buildInsights([...rows("966500000001", [1]), ...rows("966500000002", [20, 13, 6, 1]), ...rows("966500000003", [40, 37, 34, 20]), ...rows("966500000004", [90])], { stoppedDays: 45, silverOrders: 3, goldOrders: 10 }, NOW);
    const by = Object.fromEntries(result.map((item) => [item.phone.slice(-1), item]));
    expect([by["1"].segment, by["2"].segment, by["3"].segment, by["4"].segment]).toEqual(["new", "regular", "declining", "stopped"]);
    expect(by["2"]).toMatchObject({ orders: 4, average: 40, favorite: "لاتيه", tier: "silver" });
  });

  it("splits each month into new and returning customers", async () => {
    const { monthlyRetention } = await import("../lib/customer-insights");
    const at = (iso: string, phone: string) => ({ phone, name: "", total: 1, at: iso, items: [] });
    expect(monthlyRetention([at("2026-02-02T10:00:00Z", "1"), at("2026-03-02T10:00:00Z", "1"), at("2026-03-03T10:00:00Z", "2")], 2, NOW)).toEqual([{ month: "2026-02", newCustomers: 1, returning: 0 }, { month: "2026-03", newCustomers: 1, returning: 1 }]);
  });
});

describe("table QR message", () => {
  it("reads the table number", async () => {
    const { parseTableMessage, tableMessage } = await import("../lib/catalog-tables");
    expect(parseTableMessage(tableMessage(7))).toBe(7);
    expect(parseTableMessage("طلب من الطاولة رقم ١٢")).toBe(12);
    expect(parseTableMessage("ابغى طاولة 3")).toBe(0);
  });
});

describe("automatic messages", () => {
  it("sends a personal win-back once, only to its owner, and counts the return", async () => {
    const { saveCareSettings, runCustomerCareFor, careCodeProblem, insightOrders, winbackReport } = await import("../lib/customer-care");
    await saveCareSettings("t-win", { winback: { enabled: true, percent: 15 } });
    await order("t-win", "966500000111", daysAgo(60));
    sent.length = 0;
    expect(await runCustomerCareFor("t-win", NOW)).toBe(1);
    expect(sent[0].text).toContain("لاتيه");
    const code = sent[0].text.match(/BACK-[A-Z2-9]{5}/)![0];
    expect(await careCodeProblem("t-win", code, "966500000999", NOW)).toContain("خاص بعميل آخر");
    expect(await careCodeProblem("t-win", code, "966500000111", NOW)).toBe("");
    expect(await runCustomerCareFor("t-win", new Date(NOW.getTime() + 86_400_000))).toBe(0);
    await order("t-win", "966500000111", new Date(NOW.getTime() + 2 * 86_400_000).toISOString(), 80);
    expect(await winbackReport("t-win", await insightOrders("t-win"))).toEqual({ sent: 1, returned: 1, revenue: 80 });
  });

  it("skips only customers contacted within 60 days, by the same kind of message", async () => {
    const { saveCareSettings, runCustomerCareFor } = await import("../lib/customer-care");
    const { prisma } = await import("../lib/prisma");
    await saveCareSettings("t-recent", { winback: { enabled: true } });
    for (const [phone, kind, days] of [["966500000771", "winback", 59], ["966500000772", "winback", 61], ["966500000773", "quiet", 1]] as const) {
      await order("t-recent", phone, daysAgo(90));
      await prisma.$executeRaw`INSERT INTO customer_care_sends (tenant_id, kind, phone, ref, ok, created_at) VALUES ('t-recent', ${kind}, ${phone}, 'old', 1, ${daysAgo(days)})`;
    }
    sent.length = 0;
    // Two runs at the same moment message each customer once.
    const runs = await Promise.all([runCustomerCareFor("t-recent", NOW), runCustomerCareFor("t-recent", NOW)]);
    expect(runs[0] + runs[1]).toBe(2);
    expect(sent.map((item) => item.to).sort()).toEqual(["966500000772", "966500000773"]);
  });

  it("holds a message nobody can receive yet, then sends it", async () => {
    const { saveCareSettings, runCustomerCareFor } = await import("../lib/customer-care");
    const { listDiscounts } = await import("../lib/catalog-discounts");
    await saveCareSettings("t-hold", { winback: { enabled: true } });
    await order("t-hold", "966500000222", daysAgo(60));
    windowExpired = true;
    expect(await runCustomerCareFor("t-hold", NOW)).toBe(0);
    expect(await listDiscounts("t-hold")).toHaveLength(0);
    windowExpired = false;
    expect(await runCustomerCareFor("t-hold", NOW)).toBe(1);
  });

  it("sends nothing at night", async () => {
    const { saveCareSettings, runCustomerCareFor } = await import("../lib/customer-care");
    await saveCareSettings("t-night", { winback: { enabled: true } });
    await order("t-night", "966500000333", daysAgo(60));
    expect(await runCustomerCareFor("t-night", new Date("2026-03-18T22:00:00.000Z"))).toBe(0);
  });

  it("gives a birthday gift once a year and limits the quiet-hours code to its hours", async () => {
    const { saveCareSettings, setBirthday, runCustomerCareFor, careCodeProblem } = await import("../lib/customer-care");
    await saveCareSettings("t-gift", { birthday: { enabled: true }, quiet: { enabled: true, from: "15:00", to: "17:00" } });
    expect(await setBirthday("t-gift", "966500000444", 3, 18)).toBe(true);
    expect(await setBirthday("t-gift", "966500000444", 2, 31)).toBe(false);
    await order("t-gift", "966500000444", daysAgo(3));
    await order("t-gift", "966500000444", daysAgo(1));
    sent.length = 0;
    expect(await runCustomerCareFor("t-gift", NOW)).toBe(2);
    expect(await runCustomerCareFor("t-gift", NOW)).toBe(0);
    const happy = sent.map((item) => item.text.match(/HAPPY-[A-Z2-9]{5}/)?.[0]).find(Boolean)!;
    expect(await careCodeProblem("t-gift", happy, "966500000444", NOW)).toBe("");
    expect(await careCodeProblem("t-gift", happy, "966500000444", new Date(NOW.getTime() + 3 * 3_600_000))).toContain("ساعات محددة");
  });

  it("asks for a rating once, takes the digit only while it is the last question", async () => {
    const { saveCareSettings, runCustomerCareFor, handleOrderRatingReply, ratingSummary } = await import("../lib/customer-care");
    await saveCareSettings("t-rate", { rating: { enabled: true, afterMinutes: 30, googleUrl: "https://g.page/r/abc/review" } }, new Date(NOW.getTime() - 3 * 3_600_000));
    await order("t-rate", "966500000555", new Date(NOW.getTime() - 3_600_000).toISOString());
    sent.length = 0;
    expect(await runCustomerCareFor("t-rate", NOW)).toBe(1);
    expect(await runCustomerCareFor("t-rate", NOW)).toBe(0);
    const { whatsappThreadIds } = await import("../lib/whatsapp-inbox");
    const input = { tenantId: "t-rate", conversationId: whatsappThreadIds("t-rate", "966500000555").conversationId, phone: "966500000555" };
    expect(await handleOrderRatingReply({ ...input, text: "مرحبا" }, NOW)).toBe(false);
    expect(await handleOrderRatingReply({ ...input, text: "٥" }, NOW)).toBe(true);
    expect(sent.at(-1)!.text).toContain("https://g.page/r/abc/review");
    expect(await handleOrderRatingReply({ ...input, text: "1" }, NOW)).toBe(false);
    expect(await ratingSummary("t-rate")).toEqual({ count: 1, average: 5, low: 0 });
  });

  it("welcomes the first order and rewards reaching silver", async () => {
    const { saveCareSettings, onOrderCompleted } = await import("../lib/customer-care");
    await saveCareSettings("t-tier", { welcome: { enabled: true }, tiers: { enabled: true, silverOrders: 2, goldOrders: 5 } });
    await order("t-tier", "966500000666", daysAgo(2));
    sent.length = 0;
    await onOrderCompleted("t-tier", "966500000666", NOW);
    await onOrderCompleted("t-tier", "966500000666", NOW);
    expect(sent).toHaveLength(1);
    await order("t-tier", "966500000666", daysAgo(1));
    await onOrderCompleted("t-tier", "966500000666", NOW);
    expect(sent.at(-1)!.text).toMatch(/SILVER-[A-Z2-9]{5}/);
  });
});
