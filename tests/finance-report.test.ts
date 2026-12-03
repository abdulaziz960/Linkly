import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { changePercent, history, monthOf, parseAmount, paymentChannel, readMonthInput, reportFileName, revenueRows, shiftMonth, summarize, type LedgerPayment } from "../lib/finance-report";

const testDbPath = join(process.cwd(), "tests", ".tmp-finance.db");
const requirePlatformAdmin = vi.fn();
const recordAdminAction = vi.fn();
vi.mock("../lib/admin-auth", () => ({ requirePlatformAdmin: (...a: unknown[]) => requirePlatformAdmin(...a) }));
vi.mock("../lib/admin-audit", () => ({ recordAdminAction: (...a: unknown[]) => recordAdminAction(...a) }));

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

const payment = (patch: Partial<LedgerPayment>): LedgerPayment => ({
  id: "p1", tenantId: "t1", companyName: "شركة", source: "اشتراك", status: "مكتمل", gateway: "moyasar", paymentMethod: "creditcard/mada",
  moyasarId: "inv_1", createdAt: "2026-11-10T09:00:00.000Z", completedAt: "2026-11-10T09:05:00.000Z", totalAmount: 115, vatAmount: 15, ...patch
});

describe("the monthly finance figures", () => {
  it("takes completed real payments of the month in Riyadh time", () => {
    const rows = revenueRows([
      payment({}),
      payment({ id: "late", completedAt: "2026-11-30T21:30:00.000Z" }),
      payment({ id: "early", completedAt: "2026-10-31T21:30:00.000Z", tenantId: "t2", gateway: "manual", moyasarId: "", paymentMethod: "تحويل بنكي", totalAmount: 230, vatAmount: 30 }),
      payment({ id: "pending", status: "قيد الانتظار" }),
      payment({ id: "sim", gateway: "test" }),
      payment({ id: "stripe", gateway: "", moyasarId: "stripe_test_1" }),
      payment({ id: "free", totalAmount: 0, vatAmount: 0 })
    ], "2026-11", { early: "حوالة الراجحي" });
    expect(rows.map((row) => row.id)).toEqual(["early", "p1"]);
    expect(rows[0]).toMatchObject({ date: "2026-11-01", kind: "bank", method: "تحويل بنكي", note: "حوالة الراجحي" });
    expect(rows[1]).toMatchObject({ kind: "electronic", method: "دفع إلكتروني" });

    expect(summarize(rows, [{ amount: 100.1 }, { amount: 50.2 }])).toMatchObject({
      collected: 345, vat: 45, expenses: 150.3, profit: 149.7, operations: 2, clients: 2, byKind: { electronic: 115, bank: 230, other: 0 }
    });
    expect(summarize([], [{ amount: 80 }]).profit).toBe(-80);
  });

  it("totals every month that has anything in it", () => {
    const all = history(
      [payment({}), payment({ id: "oct", completedAt: "2026-10-03T09:00:00.000Z", totalAmount: 230, vatAmount: 30 }), payment({ id: "open", status: "قيد الانتظار", completedAt: "2026-08-01T00:00:00.000Z" })],
      [{ month: "2026-11", amount: 40 }, { month: "2026-09", amount: 10 }, { month: "2027-05", amount: 999 }], "2026-12"
    );
    expect(all.months.map((row) => [row.month, row.expenses, row.collected, row.profit])).toEqual([["2026-11", 40, 115, 60], ["2026-10", 0, 230, 200], ["2026-09", 10, 0, -10]]);
    expect(all.total).toMatchObject({ expenses: 50, collected: 345, vat: 45, profit: 250, byKind: { electronic: 345 } });
    expect(history([], [{ month: "2026-01", amount: 5, vendor: "Resend" }, { month: "2025-12", amount: 7, vendor: "Resend" }], "2026-12").total.byVendor).toEqual([{ vendor: "Resend", total: 12 }]);
    // A month the team only wrote a note for is on record too.
    expect(history([], [], "2026-12", ["2026-07"]).months.map((row) => row.month)).toEqual(["2026-07"]);
  });

  it("names how each payment arrived", () => {
    expect(paymentChannel({ gateway: "shopify", paymentMethod: "", moyasarId: "x" })?.method).toBe("Shopify");
    expect(paymentChannel({ gateway: "manual", paymentMethod: "نقدًا", moyasarId: "" })).toEqual({ kind: "other", method: "نقدًا" });
    expect(paymentChannel({ gateway: "manual", paymentMethod: "", moyasarId: "" })).toEqual({ kind: "other", method: "إضافة يدوية" });
    expect(paymentChannel({ gateway: "", paymentMethod: "", moyasarId: "inv_9" })?.kind).toBe("electronic");
  });

  it("handles months, amounts and the file name", () => {
    expect(monthOf(new Date("2026-12-31T22:00:00Z"))).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(reportFileName("2026-11")).toBe("لنكلي - نوفمبر");
    expect(parseAmount("١٬٢٣٤٫٥")).toBe(1234.5);
    expect(parseAmount("1,000.25")).toBe(1000.25);
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("")).toBeNull();
    expect(changePercent(150, 100)).toBe(50);
    expect(changePercent(150, 0)).toBeNull();
  });

  it("refuses unreadable input and drops empty lines", () => {
    expect(readMonthInput({ month: "2026-13", expenses: [] }).ok).toBe(false);
    expect(readMonthInput({ month: "2026-11", expenses: [{ vendor: "", amount: "5" }] }).ok).toBe(false);
    expect(readMonthInput({ month: "2026-11", expenses: [{ vendor: "Resend", amount: "abc" }] }).ok).toBe(false);
    const read = readMonthInput({ month: "2026-11", expenses: [{ vendor: "", usage: "", amount: "" }, { vendor: "Resend", amount: "75" }] });
    expect(read.ok && read.value.expenses).toEqual([{ vendor: "Resend", usage: "", amount: 75 }]);
  });
});

describe("the finance admin routes", () => {
  const put = (body: unknown, origin = "http://localhost") => new NextRequest("http://localhost/api/admin/finance", { method: "PUT", headers: { origin, host: "localhost", "content-type": "application/json" }, body: JSON.stringify(body) });

  it("is for billing admins only", async () => {
    const { PUT } = await import("../app/api/admin/finance/route");
    const { GET } = await import("../app/api/admin/finance/report/route");
    requirePlatformAdmin.mockResolvedValue(null);
    expect((await PUT(put({ month: "2026-11", expenses: [] }))).status).toBe(403);
    expect((await GET(new NextRequest("http://localhost/api/admin/finance/report?month=2026-11"))).status).toBe(403);
    expect(requirePlatformAdmin).toHaveBeenCalledWith("billing");
    requirePlatformAdmin.mockResolvedValue({ id: "a", email: "admin@test", name: "Admin" });
    expect((await PUT(put({ month: "2026-11", expenses: [] }, "https://evil.example"))).status).toBe(403);
  });

  it("saves a month and prints a summary that names no client", async () => {
    const { PUT } = await import("../app/api/admin/finance/route");
    const { GET } = await import("../app/api/admin/finance/report/route");
    const { ensureSchema } = await import("../lib/database");
    const { prisma } = await import("../lib/prisma");
    const { loadFinanceMonth } = await import("../lib/finance-store");
    requirePlatformAdmin.mockResolvedValue({ id: "a", email: "admin@test", name: "Admin" });
    await ensureSchema();
    await prisma.campaignPayment.create({ data: { id: "cpay-fin", tenantId: "tenant-fin", messages: 100, amount: 230, status: "مكتمل", gateway: "manual", paymentMethod: "تحويل بنكي", metadataJson: JSON.stringify({ kind: "manual" }), createdAt: "2026-03-04T10:00:00.000Z", completedAt: "2026-03-04T10:00:00.000Z" } });

    const body = { month: "2026-03", expenses: [{ vendor: "Google Cloud", usage: "الاستضافة", amount: "100.5" }, { vendor: "<script>", amount: "10" }], monthNote: "إقفال الشهر", paymentNotes: { "cpay-fin": "حوالة الأهلي" } };
    expect((await PUT(put(body))).status).toBe(200);
    // Saving again replaces the lines instead of adding to them.
    expect((await PUT(put(body))).status).toBe(200);
    const data = await loadFinanceMonth("2026-03", new Date("2026-04-02T00:00:00Z"));
    expect(data.expenses.map((line) => [line.vendor, line.amount])).toEqual([["Google Cloud", 100.5], ["<script>", 10]]);
    expect(data.rows).toMatchObject([{ id: "cpay-fin", kind: "bank", total: 230, vat: 30, note: "حوالة الأهلي" }]);
    expect(data.summary).toMatchObject({ collected: 230, expenses: 110.5, profit: 89.5 });
    expect(data.months).toContain("2026-03");
    expect((await loadFinanceMonth("2026-04", new Date("2026-04-02T00:00:00Z"))).previousExpenses).toHaveLength(2);

    const report = await GET(new NextRequest("http://localhost/api/admin/finance/report?month=2026-03&print=1"));
    const html = await report.text();
    expect(report.headers.get("content-type")).toContain("text/html");
    expect(html).toContain("<title>لنكلي - مارس</title>");
    expect(html).toContain("/assets/linkly-logo.png");
    // Clients are totals only: no payment line or note of theirs is printed.
    expect(html).not.toContain("حوالة الأهلي");
    expect(html).toContain("إقفال الشهر");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("89.50");
    expect(html).toContain("window.print()");
    expect(recordAdminAction).toHaveBeenCalledWith(expect.anything(), "update-finance-month", { type: "finance", id: "2026-03" }, expect.any(String));

    expect((await PUT(put({ month: "2026-03", expenses: [], monthNote: "", paymentNotes: { "cpay-fin": "" } }))).status).toBe(200);
    const cleared = await loadFinanceMonth("2026-03");
    expect([cleared.expenses, cleared.monthNote, cleared.rows[0].note]).toEqual([[], "", ""]);
  });
});
