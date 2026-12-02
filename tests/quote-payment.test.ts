import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-quote-payment.db");
const admin = { id: "adm-1", email: "admin@example.com", name: "مدير المنصة" };
let owner: { id: string; name: string; email: string; role: string; tenantId: string } | null = null;
let charge: Record<string, unknown> | null = null;

vi.mock("../lib/admin-auth", () => ({ requirePlatformAdmin: async () => admin }));
vi.mock("../lib/origin-guard", () => ({ isTrustedOrigin: () => true }));
vi.mock("../lib/admin-audit", () => ({ recordAdminAction: async () => undefined }));
vi.mock("../lib/auth", async (original) => ({ ...(await original<object>()), getCurrentUser: async () => owner }));
vi.mock("../lib/moyasar", async (original) => ({ ...(await original<object>()), fetchMoyasarPayment: async () => charge }));

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("MOYASAR_SECRET_KEY", "sk_test_unit");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

const json = (url: string, payload?: unknown) => new NextRequest(`http://localhost${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });

async function approvedQuote(email: string, overrides: Record<string, unknown> = {}) {
  const list = await import("../app/api/admin/quotes/route");
  const send = await import("../app/api/admin/quotes/[id]/send/route");
  const answer = await import("../app/api/quotes/answer/[token]/route");
  const body = {
    customerName: "شركة الاختبار", contactName: "ماجد", email, phone: "0555123456", billingCycle: "سنوي", validityDays: 7, eyebrow: "حملة", headline: "عنوان", subtitle: "وصف", terms: ["شرط"], paymentTerms: "سداد فوري",
    lines: [{ serviceId: "s1", name: "رسائل واتساب ترويجية", description: "وصف", quantity: 1, unitPriceHalalas: 2_250_000, vatRate: 15, fields: { messages: "75000" } }],
    ...overrides
  };
  const id = (await (await list.POST(json("/api/admin/quotes", body))).json()).data.id as string;
  const token = (await (await send.POST(json("/s"), { params: Promise.resolve({ id }) })).json()).data.url.split("/q/")[1] as string;
  await answer.POST(json("/x", { answer: "approve" }), { params: Promise.resolve({ token }) });
  const { getQuote } = await import("../lib/quotes/store");
  return { id, token, quote: (await getQuote(id))! };
}

async function payByCard(token: string, moyasarPaymentId: string) {
  const route = await import("../app/api/quotes/pay/[token]/route");
  const response = await route.POST(json("/pay", { moyasarPaymentId }), { params: Promise.resolve({ token }) });
  return { status: response.status, body: await response.json() as { outcome?: string; error?: string } };
}

const gateway = (paymentId: string, amount: number, status = "paid") => ({ id: "pay_x", status, amount, metadata: { payment_id: paymentId }, sourceType: "creditcard", sourceCompany: "mada" });

describe("a workspace opened by an approved quote", () => {
  it("can only pay the quote: no other package or price, and the payment does not lapse", async () => {
    const { prisma } = await import("../lib/prisma");
    const { token, quote } = await approvedQuote("owner@one.example");
    await prisma.subscriptionPayment.update({ where: { id: quote.paymentId }, data: { createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString() } });

    owner = { id: "u1", name: "o", email: "owner@one.example", role: "مالك الحساب", tenantId: quote.tenantId };
    const checkout = await import("../app/api/billing/checkout/route");
    const plan = (await prisma.plan.findUnique({ where: { name: "باقة الأفراد" } }))!;
    const answer = await checkout.POST(json("/api/billing/checkout", { planId: plan.id, billingCycle: "شهري" }));
    expect(await answer.json()).toEqual({ paymentUrl: `/q/${token}/pay` });
    expect(await prisma.subscriptionPayment.count({ where: { tenantId: quote.tenantId } })).toBe(1);

    const { reconcileStalePendingPayments, markPaymentOutcome } = await import("../lib/subscriptions");
    await reconcileStalePendingPayments();
    await markPaymentOutcome("subscription", quote.paymentId, "expired");
    expect((await prisma.subscriptionPayment.findUnique({ where: { id: quote.paymentId } }))!.status).toBe("قيد الانتظار");

    const { setSubscriptionPaymentPromo } = await import("../lib/promo-codes");
    expect(await setSubscriptionPaymentPromo(owner, quote.paymentId, "ANY")).toMatchObject({ ok: false, status: 400 });
  });

  it("is activated by a card payment of exactly the quote's total, and by nothing else", async () => {
    const { prisma } = await import("../lib/prisma");
    const { token, quote, id } = await approvedQuote("owner@two.example");

    charge = gateway(quote.paymentId, 179_100);
    expect((await payByCard(token, "pay_small")).status).toBe(409);
    charge = gateway("another-row", quote.totalHalalas);
    expect((await payByCard(token, "pay_other")).status).toBe(409);
    charge = gateway(quote.paymentId, quote.totalHalalas, "failed");
    expect((await payByCard(token, "pay_declined")).body.outcome).toBe("failed");
    expect((await prisma.subscriptionPayment.findUnique({ where: { id: quote.paymentId } }))!.status).toBe("قيد الانتظار");
    expect((await prisma.subscription.findUnique({ where: { tenantId: quote.tenantId } }))!.status).toBe("متوقف");

    charge = gateway(quote.paymentId, quote.totalHalalas);
    expect((await payByCard(token, "pay_good")).body.outcome).toBe("completed");
    expect(await prisma.subscription.findUnique({ where: { tenantId: quote.tenantId } })).toMatchObject({ status: "نشط", amount: 22500, billingCycle: "سنوي" });
    expect(await prisma.campaignBalance.findUnique({ where: { tenantId: quote.tenantId } })).toMatchObject({ balance: 75000, purchasedBalance: 75000 });
    const { getQuote, openWorkspaceQuote } = await import("../lib/quotes/store");
    expect((await getQuote(id))!.paidAt).not.toBe("");
    expect(await openWorkspaceQuote(quote.tenantId)).toBeNull();

    // Paying again, or the team confirming a transfer afterwards, adds nothing.
    expect((await payByCard(token, "pay_good")).body.outcome).toBe("completed");
    const confirm = await import("../app/api/admin/quotes/[id]/payment/route");
    expect((await confirm.POST(json("/p"), { params: Promise.resolve({ id }) })).status).toBe(409);
    expect((await prisma.campaignBalance.findUnique({ where: { tenantId: quote.tenantId } }))!.balance).toBe(75000);
  });

  it("lets an existing client pay by card without touching their subscription", async () => {
    const { prisma } = await import("../lib/prisma");
    const first = await approvedQuote("owner@three.example");
    const before = (await prisma.subscription.findUnique({ where: { tenantId: first.quote.tenantId } }))!;
    const second = await approvedQuote("owner@three.example", { existingTenantId: first.quote.tenantId });
    expect(second.quote.paymentId).toMatch(/^cpay-quote-/);
    charge = gateway(second.quote.paymentId, second.quote.totalHalalas);
    expect((await payByCard(second.token, "pay_existing")).body.outcome).toBe("completed");
    expect((await prisma.campaignBalance.findUnique({ where: { tenantId: first.quote.tenantId } }))!.balance).toBe(75000);
    expect(await prisma.subscription.findUnique({ where: { tenantId: first.quote.tenantId } })).toEqual(before);
    const { getQuote } = await import("../lib/quotes/store");
    expect((await getQuote(second.id))!.paidAt).not.toBe("");
  });
});

describe("the bank account shown on quotes", () => {
  it("is saved only with a name and an IBAN whose check digits add up", async () => {
    const { saveBankDetails, getBankDetails } = await import("../lib/quotes/bank-store");
    const { hasBank } = await import("../lib/quotes/bank");
    expect(hasBank(await getBankDetails())).toBe(false);
    const good = { bankName: "بنك الاختبار", accountName: "شركة الاختبار", iban: "sa03 8000 0000 6080 1016 7519", accountNumber: "" };
    expect((await saveBankDetails({ ...good, iban: "SA0380000000608010167518" })).ok).toBe(false);
    expect((await saveBankDetails({ ...good, accountName: "" })).ok).toBe(false);
    expect((await saveBankDetails(good)).ok).toBe(true);
    expect((await getBankDetails()).iban).toBe("SA0380000000608010167519");
  });
});
