import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-catalog-paid-receipt.db");
const tenantId = "tenant-paid-receipt";

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-integration-encryption-key");
});

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

describe("paid catalog order", () => {
  it("sends the text confirmation and then the receipt PDF, once", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { encryptSecret } = await import("../lib/secret-storage");
    const { saveCatalogSettings } = await import("../lib/catalog");
    const { processOrderPaymentCallback } = await import("../lib/catalog-payments");
    await ensureSchema();

    await prisma.integrationSetting.create({
      data: {
        id: `wa-${tenantId}`, tenantId, provider: "whatsapp_cloud", status: "connected",
        businessName: "", wabaName: "", phoneNumber: "", phoneNumberId: "pnid-rc", wabaId: "waba-rc",
        appId: "", configId: "", verifyToken: "", accessToken: encryptSecret("tok"),
        webhookUrl: "/api/meta/webhook", updatedAt: new Date().toISOString()
      }
    });
    await saveCatalogSettings(tenantId, { paymentEnabled: true, gatewaySecretKey: "sk_test_abcdefghijklmnop1234" });
    await prisma.customer.create({ data: { id: "cust-rc", name: "سارة العتيبي", phone: "966500001111", initial: "س", tenantId } });
    await prisma.conversation.create({ data: { id: "conv-rc", customerId: "cust-rc", channel: "whatsapp", lastMessage: "", status: "closed", assignee: "بدون موظف", tenantId } });
    // an inbound message keeps the 24h window open
    await prisma.message.create({ data: { id: "wa-in-rc", conversationId: "conv-rc", direction: "in", text: "أبغى أشتري", time: "10:00", createdAt: new Date().toISOString(), author: "سارة" } });
    await prisma.catalogOrder.create({
      data: {
        id: "ord-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", tenantId, conversationId: "conv-rc", customerName: "سارة العتيبي", customerPhone: "966500001111",
        productId: "p1", productName: "ساعة ذكية", unitPrice: 349, quantity: 1, total: 349, currency: "SAR",
        status: "awaiting_payment", paymentId: "inv-1", paymentUrl: "https://pay.test/inv-1", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
      }
    });

    const sent: Array<{ url: string; body: any }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      const target = String(url);
      if (target.includes("api.moyasar.com/v1/invoices/inv-1")) {
        return new Response(JSON.stringify({ id: "inv-1", status: "paid", amount: 34900, metadata: { order_id: "ord-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" } }));
      }
      sent.push({ url: target, body: init.body instanceof FormData ? "form" : JSON.parse(String(init.body)) });
      if (target.endsWith("/media")) return new Response(JSON.stringify({ id: "doc-rc" }));
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }));
    }));

    const first = await processOrderPaymentCallback("ord-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
    expect(first.body.status).toBe("paid");

    const messages = sent.filter((call) => call.url.endsWith("/messages")).map((call) => call.body);
    expect(messages[0]).toMatchObject({ type: "text" });
    expect(messages[0].text.body).toContain("ORD-AAAAAAAA");
    expect(messages[1]).toMatchObject({ type: "document", document: { id: "doc-rc", filename: "receipt-ORD-AAAAAAAA.pdf" } });

    // a second delivery of the same callback sends nothing more
    const before = sent.length;
    await processOrderPaymentCallback("ord-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
    expect(sent.length).toBe(before);
  }, 30_000);
});

describe("pickup order with a branch", () => {
  it("sends the branch location and a line to head there, after the receipt", async () => {
    const { prisma } = await import("../lib/prisma");
    const { processOrderPaymentCallback } = await import("../lib/catalog-payments");
    const { recordOrderBranch } = await import("../lib/catalog-branches");
    const { ensureBranchesSchema } = await import("../lib/branches-schema");
    const { recordOrderPickup } = await import("../lib/catalog-pickup");
    await ensureBranchesSchema();
    const now = new Date().toISOString();
    await prisma.$executeRaw`INSERT INTO branches (id, tenant_id, name, address, latitude, longitude, map_url, active, created_at, updated_at) VALUES ('rb-1', ${tenantId}, 'فرع العليا', 'الرياض - العليا', 24.69, 46.68, '', 1, ${now}, ${now})`;
    const id = "ord-bbbbbbbb-1111-4222-8333-444444444444";
    await prisma.catalogOrder.create({
      data: { id, tenantId, conversationId: "conv-rc", customerName: "سارة العتيبي", customerPhone: "966500001111", productId: "p1", productName: "قهوة", unitPrice: 20, quantity: 1, total: 20, currency: "SAR", status: "awaiting_payment", paymentId: "inv-branch", paymentUrl: "x", createdAt: now, updatedAt: now }
    });
    await recordOrderBranch(tenantId, id, { id: "rb-1", name: "فرع العليا" });
    await recordOrderPickup(id, { kind: "car", plate: "ABC 123", carDetails: "" });

    const sent: Array<{ url: string; body: any }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      const target = String(url);
      if (target.includes("/invoices/inv-branch")) return new Response(JSON.stringify({ id: "inv-branch", status: "paid", amount: 2000, metadata: { order_id: id } }));
      sent.push({ url: target, body: init.body instanceof FormData ? "form" : JSON.parse(String(init.body)) });
      if (target.endsWith("/media")) return new Response(JSON.stringify({ id: "doc-b" }));
      return new Response(JSON.stringify({ messages: [{ id: `wamid.b${sent.length}` }] }));
    }));

    await processOrderPaymentCallback(id);
    const messages = sent.filter((call) => call.url.endsWith("/messages")).map((call) => call.body);
    const types = messages.map((message) => message.type);
    expect(types.slice(0, 2)).toEqual(["text", "document"]);
    const head = messages.find((message) => message.type === "text" && String(message.text.body).includes("تفضّل بالتوجه"));
    expect(head.text.body).toContain("فرع العليا");
    expect(head.text.body).toContain("https://www.google.com/maps/search/?api=1&query=24.69,46.68");
    // A curbside order gets one button to say "I'm outside".
    const arrive = messages.find((message) => message.type === "interactive");
    expect(arrive.interactive.action.buttons[0].reply).toMatchObject({ id: "car_arrived" });
    const pin = messages.find((message) => message.type === "location");
    expect(pin.location).toMatchObject({ latitude: 24.69, longitude: 46.68, name: "فرع العليا" });
  }, 30_000);
});

describe("awaiting-payment reconcile", () => {
  it("confirms an order whose callback never arrived, and leaves unpaid ones alone", async () => {
    const { prisma } = await import("../lib/prisma");
    const { reconcileAwaitingOrders } = await import("../lib/catalog-payments");

    const base = { tenantId, conversationId: "conv-rc", customerName: "سارة العتيبي", customerPhone: "966500001111", productId: "p1", productName: "سماعة", unitPrice: 100, quantity: 1, total: 100, currency: "SAR", status: "awaiting_payment", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await prisma.catalogOrder.create({ data: { ...base, id: "ord-11111111-2222-4333-8444-555555555555", paymentId: "inv-paid", paymentUrl: "x" } });
    await prisma.catalogOrder.create({ data: { ...base, id: "ord-99999999-2222-4333-8444-555555555555", paymentId: "inv-open", paymentUrl: "x" } });

    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const target = String(url);
      if (target.includes("/invoices/inv-paid")) return new Response(JSON.stringify({ id: "inv-paid", status: "paid", amount: 10000, metadata: { order_id: "ord-11111111-2222-4333-8444-555555555555" } }));
      if (target.includes("/invoices/inv-open")) return new Response(JSON.stringify({ id: "inv-open", status: "initiated", amount: 10000, metadata: { order_id: "ord-99999999-2222-4333-8444-555555555555" } }));
      if (target.endsWith("/media")) return new Response(JSON.stringify({ id: "doc-2" }));
      return new Response(JSON.stringify({ messages: [{ id: "wamid.R" }] }));
    }));

    const result = await reconcileAwaitingOrders();
    expect(result.checked).toBeGreaterThanOrEqual(2);
    expect((await prisma.catalogOrder.findUnique({ where: { id: "ord-11111111-2222-4333-8444-555555555555" } }))?.status).toBe("paid");
    expect((await prisma.catalogOrder.findUnique({ where: { id: "ord-99999999-2222-4333-8444-555555555555" } }))?.status).toBe("awaiting_payment");
  }, 30_000);
});
