import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-payments-ledger.db");

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("MOYASAR_SECRET_KEY", "sk_test_unit");
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("payment request metadata", () => {
  it("stamps every payment request with the platform name Linkly and traceable ids", async () => {
    const { buildPaymentMetadata, PAYMENT_PLATFORM_NAME } = await import("../lib/moyasar");
    const metadata = buildPaymentMetadata({
      kind: "subscription",
      tenantId: "tenant-abc",
      paymentId: "sub-pay-1",
      initiatedBy: "owner",
      companyName: "شركة الاختبار",
      planId: "plan-growth",
      planName: "باقة النمو",
      gateway: "moyasar"
    });

    expect(PAYMENT_PLATFORM_NAME).toBe("Linkly");
    expect(metadata.platform).toBe("Linkly");
    expect(metadata.product).toContain("Linkly");
    expect(metadata).toMatchObject({
      payment_kind: "subscription",
      payment_id: "sub-pay-1",
      tenant_id: "tenant-abc",
      initiated_by: "owner",
      plan_id: "plan-growth",
      plan_name: "باقة النمو",
      company_name: "شركة الاختبار",
      gateway: "moyasar"
    });
    for (const value of Object.values(metadata)) expect(typeof value).toBe("string");
  });

  it("includes the message count for campaign top-ups and bounds long values", async () => {
    const { buildPaymentMetadata } = await import("../lib/moyasar");
    const metadata = buildPaymentMetadata({
      kind: "campaign_topup",
      tenantId: "tenant-abc",
      paymentId: "pay-1",
      initiatedBy: "owner",
      companyName: "x".repeat(500),
      messages: 5000
    });
    expect(metadata.platform).toBe("Linkly");
    expect(metadata.messages).toBe("5000");
    expect(metadata.company_name.length).toBeLessThanOrEqual(80);
  });

  it("sends platform: Linkly to Moyasar even when a caller passes metadata without it", async () => {
    const { createMoyasarInvoice } = await import("../lib/moyasar");
    let sentBody: Record<string, unknown> | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: "inv_1", status: "initiated", url: "https://pay.example/inv_1" }), { status: 201 });
    }));

    await createMoyasarInvoice({ amount: 10, description: "x", callbackUrl: "https://app.example/cb", metadata: { foo: "bar" } });
    expect(sentBody).not.toBeNull();
    expect((sentBody as unknown as { metadata: Record<string, string> }).metadata).toMatchObject({ platform: "Linkly", foo: "bar" });
    expect((sentBody as unknown as { amount: number; currency: string })).toMatchObject({ amount: 1000, currency: "SAR" });
  });
});

describe("statement descriptor", () => {
  // The rule Moyasar.js 1.16.0 enforces; it throws (breaking checkout) on anything else.
  const MOYASAR_FORM_RULE = /^[\w\s\d\-~]{1,64}$/;

  afterEach(() => {
    vi.stubEnv("MOYASAR_STATEMENT_DESCRIPTOR", "");
  });

  it("defaults to the platform name", async () => {
    const { paymentStatementDescriptor } = await import("../lib/moyasar");
    vi.stubEnv("MOYASAR_STATEMENT_DESCRIPTOR", "");
    expect(paymentStatementDescriptor()).toBe("Linkly");
  });

  it("always yields a value Moyasar's form accepts, whatever is configured", async () => {
    const { paymentStatementDescriptor, STATEMENT_DESCRIPTOR_MAX_LENGTH } = await import("../lib/moyasar");
    const cases: Array<[string, string]> = [
      ["Linkly SA", "Linkly SA"],
      ["linklysa.io", "linklysa io"],
      ["  Linkly   -  Audience  ", "Linkly - Audience"],
      ["لينكلي", "Linkly"],
      ["...", "Linkly"],
      ["Linkly <script>", "Linkly script"],
      ["A very long descriptor that goes on and on", "A very long descriptor"]
    ];
    for (const [configured, expected] of cases) {
      vi.stubEnv("MOYASAR_STATEMENT_DESCRIPTOR", configured);
      const value = paymentStatementDescriptor();
      expect(value).toBe(expected);
      expect(value).toMatch(MOYASAR_FORM_RULE);
      expect(value).toMatch(/^[A-Za-z0-9 -]{1,64}$/);
      expect(value.length).toBeLessThanOrEqual(STATEMENT_DESCRIPTOR_MAX_LENGTH);
    }
  });

  it("is sent with saved-card charges, inside source", async () => {
    const { chargeSavedCard } = await import("../lib/moyasar");
    vi.stubEnv("AUTO_RENEW_DISABLED", "");
    let sentBody: { source?: Record<string, unknown>; metadata?: Record<string, string> } | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: "pay_tok", status: "paid", amount: 49900, currency: "SAR", source: { type: "creditcard", company: "mada", message: "APPROVED" } }), { status: 201 });
    }));
    const result = await chargeSavedCard({ token: "token_abc", amountHalalas: 49900, description: "renewal" });
    expect(result.ok).toBe(true);
    expect(sentBody).not.toBeNull();
    expect((sentBody as unknown as { source: Record<string, unknown> }).source).toMatchObject({ type: "token", token: "token_abc", statement_descriptor: "Linkly" });
  });

  it("is not added to hosted invoices, whose API has no such field", async () => {
    const { createMoyasarInvoice } = await import("../lib/moyasar");
    let sentBody: Record<string, unknown> | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      sentBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: "inv_2", status: "initiated", url: "https://pay.example/inv_2" }), { status: 201 });
    }));
    await createMoyasarInvoice({ amount: 10, description: "x", callbackUrl: "https://app.example/cb" });
    expect(JSON.stringify(sentBody)).not.toContain("statement_descriptor");
  });
});

describe("Moyasar status mapping and invoice summary", () => {
  it("maps gateway invoice statuses onto our ledger outcomes", async () => {
    const { mapMoyasarInvoiceStatus } = await import("../lib/payment-status");
    expect(mapMoyasarInvoiceStatus("paid")).toBe("completed");
    expect(mapMoyasarInvoiceStatus("failed")).toBe("failed");
    expect(mapMoyasarInvoiceStatus("refunded")).toBe("refunded");
    expect(mapMoyasarInvoiceStatus("canceled")).toBe("expired");
    expect(mapMoyasarInvoiceStatus("expired")).toBe("expired");
    expect(mapMoyasarInvoiceStatus("voided")).toBe("expired");
    expect(mapMoyasarInvoiceStatus("initiated")).toBeNull();
    expect(mapMoyasarInvoiceStatus("on_hold")).toBeNull();
    expect(mapMoyasarInvoiceStatus(undefined)).toBeNull();
  });

  it("summarizes the decisive payment attempt without any card data", async () => {
    const { summarizeMoyasarInvoice } = await import("../lib/moyasar");
    const summary = summarizeMoyasarInvoice({
      id: "inv_1",
      status: "paid",
      amount: 49900,
      currency: "SAR",
      metadata: {},
      payments: [
        { id: "pay_failed", status: "failed", amount: 49900, sourceType: "creditcard", sourceCompany: "visa", message: "DECLINED", createdAt: "2026-09-16T10:00:00Z" },
        { id: "pay_ok", status: "paid", amount: 49900, sourceType: "creditcard", sourceCompany: "mada", message: "APPROVED", createdAt: "2026-09-16T10:05:00Z" }
      ]
    });
    expect(summary).toEqual({ gateway: "moyasar", gatewayStatus: "paid", gatewayPaymentId: "pay_ok", paymentMethod: "creditcard/mada", failureReason: "" });
  });

  it("keeps the decline reason when the invoice failed", async () => {
    const { summarizeMoyasarInvoice } = await import("../lib/moyasar");
    const summary = summarizeMoyasarInvoice({
      id: "inv_2",
      status: "failed",
      amount: 100,
      currency: "SAR",
      metadata: {},
      payments: [{ id: "pay_x", status: "failed", amount: 100, sourceType: "creditcard", sourceCompany: "visa", message: "INSUFFICIENT_FUNDS", createdAt: "" }]
    });
    expect(summary.failureReason).toBe("INSUFFICIENT_FUNDS");
    expect(summary.gatewayPaymentId).toBe("pay_x");
  });

  it("derives paid / overdue / trial / suspended from the subscription row", async () => {
    const { subscriptionPaymentState } = await import("../lib/payment-status");
    const now = Date.parse("2026-09-16T12:00:00Z");
    expect(subscriptionPaymentState({ status: "نشط", renewalAt: "2026-10-01" }, now)).toBe("paid");
    expect(subscriptionPaymentState({ status: "نشط", renewalAt: "2026-09-01" }, now)).toBe("overdue");
    expect(subscriptionPaymentState({ status: "تجربة", renewalAt: "2026-09-18" }, now)).toBe("trial");
    expect(subscriptionPaymentState({ status: "متوقف", renewalAt: "" }, now)).toBe("suspended");
    expect(subscriptionPaymentState(null, now)).toBe("unknown");
  });
});

describe("subscription renewal period", () => {
  it("extends from the current paid-through date when renewing the same plan early", async () => {
    const { computeSubscriptionPeriod } = await import("../lib/subscriptions");
    const period = computeSubscriptionPeriod({
      now: new Date("2026-09-16T12:00:00Z"),
      currentStatus: "نشط",
      currentPlan: "باقة النمو",
      currentRenewalAt: "2026-09-25",
      stagedPlanName: ""
    });
    expect(period).toEqual({ periodStart: "2026-09-25", periodEnd: "2026-10-25", extendedFromCurrent: true });
  });

  it("starts today for a plan change, an overdue renewal, or a trial conversion", async () => {
    const { computeSubscriptionPeriod } = await import("../lib/subscriptions");
    const now = new Date("2026-09-16T12:00:00Z");
    expect(computeSubscriptionPeriod({ now, currentStatus: "نشط", currentPlan: "باقة البداية", currentRenewalAt: "2026-09-25", stagedPlanName: "باقة النمو" }))
      .toEqual({ periodStart: "2026-09-16", periodEnd: "2026-10-16", extendedFromCurrent: false });
    expect(computeSubscriptionPeriod({ now, currentStatus: "نشط", currentPlan: "باقة النمو", currentRenewalAt: "2026-09-01", stagedPlanName: "" }).periodStart).toBe("2026-09-16");
    expect(computeSubscriptionPeriod({ now, currentStatus: "تجربة", currentPlan: "باقة البداية", currentRenewalAt: "2026-09-18", stagedPlanName: "باقة البداية" }).periodStart).toBe("2026-09-16");
  });

  it("clamps month-end overflow", async () => {
    const { computeSubscriptionPeriod } = await import("../lib/subscriptions");
    expect(computeSubscriptionPeriod({ now: new Date("2026-01-31T12:00:00Z") }).periodEnd).toBe("2026-02-28");
  });
});

describe("upgrade proration", () => {
  it("credits the unused days of the old plan against the new plan's price", async () => {
    const { computeProrationCredit } = await import("../lib/subscriptions");
    const now = new Date("2026-09-16T12:00:00Z");
    // 100 SAR/30-day plan, 10 days already used -> 20 days remaining.
    const renewalAt = new Date(now.getTime() + 20 * 86_400_000).toISOString();
    const result = computeProrationCredit({
      now,
      currentStatus: "نشط",
      currentPlan: "باقة البداية",
      currentAmount: 100,
      currentRenewalAt: renewalAt,
      newPlanName: "باقة النمو",
      newPlanPrice: 200
    });
    expect(result.creditAmount).toBe(66.67);
    expect(result.finalAmount).toBe(133.33);
  });

  it("charges the full list price for a downgrade, a same-plan renewal, or an overdue/trial subscription", async () => {
    const { computeProrationCredit } = await import("../lib/subscriptions");
    const now = new Date("2026-09-16T12:00:00Z");
    const renewalAt = new Date(now.getTime() + 20 * 86_400_000).toISOString();

    // Downgrade: new plan price is lower, so it's not treated as an upgrade.
    expect(computeProrationCredit({
      now, currentStatus: "نشط", currentPlan: "باقة الأعمال", currentAmount: 500, currentRenewalAt: renewalAt, newPlanName: "باقة البداية", newPlanPrice: 100
    })).toEqual({ creditAmount: 0, finalAmount: 100, remainingDays: 0 });

    // Same plan (renewal, not a plan change).
    expect(computeProrationCredit({
      now, currentStatus: "نشط", currentPlan: "باقة النمو", currentAmount: 200, currentRenewalAt: renewalAt, newPlanName: "باقة النمو", newPlanPrice: 200
    })).toEqual({ creditAmount: 0, finalAmount: 200, remainingDays: 0 });

    // Overdue (renewalAt already in the past) - not "still paid up".
    expect(computeProrationCredit({
      now, currentStatus: "نشط", currentPlan: "باقة البداية", currentAmount: 100, currentRenewalAt: "2026-09-01", newPlanName: "باقة النمو", newPlanPrice: 200
    })).toEqual({ creditAmount: 0, finalAmount: 200, remainingDays: 0 });

    // Trial converting - never had a paid amount to credit.
    expect(computeProrationCredit({
      now, currentStatus: "تجربة", currentPlan: "باقة البداية", currentRenewalAt: renewalAt, newPlanName: "باقة النمو", newPlanPrice: 200
    })).toEqual({ creditAmount: 0, finalAmount: 200, remainingDays: 0 });
  });

  it("never lets the credit exceed the new plan's price, even with an unusually long remaining period", async () => {
    const { computeProrationCredit } = await import("../lib/subscriptions");
    const now = new Date("2026-09-16T12:00:00Z");
    // 40 days remaining (more than the 30-day denominator) on a plan whose
    // price is close to the new one's - the raw formula would credit more
    // than the new plan even costs.
    const renewalAt = new Date(now.getTime() + 40 * 86_400_000).toISOString();
    const result = computeProrationCredit({
      now, currentStatus: "نشط", currentPlan: "باقة النمو", currentAmount: 190, currentRenewalAt: renewalAt, newPlanName: "باقة الأعمال", newPlanPrice: 195
    });
    expect(result.creditAmount).toBe(195);
    expect(result.finalAmount).toBe(0);
  });
});

describe("payment ledger writes", () => {
  it("records period, gateway details and the subscription's last payment on confirmation", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { applyConfirmedSubscriptionPayment } = await import("../lib/subscriptions");
    await ensureSchema();

    const tenantId = "tenant-ledger-renewal";
    const now = new Date().toISOString();
    const paidThrough = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    await prisma.subscription.create({
      data: { id: `sub-${tenantId}`, tenantId, companyName: "Ledger Co", ownerName: "Owner", ownerEmail: "owner@ledger.example", plan: "باقة النمو", status: "نشط", employeeLimit: 3, amount: 499, billingCycle: "شهري", renewalAt: paidThrough, createdAt: now, updatedAt: now }
    });
    await prisma.subscriptionPayment.create({
      data: { id: `pay-${tenantId}`, tenantId, amount: 499, amountHalalas: 49900, status: "قيد الانتظار", moyasarId: "inv_renewal", paymentUrl: "", createdAt: now, gateway: "moyasar", initiatedBy: "owner", metadataJson: JSON.stringify({ platform: "Linkly" }) }
    });

    const result = await applyConfirmedSubscriptionPayment(`pay-${tenantId}`, { gateway: "moyasar", gatewayStatus: "paid", gatewayPaymentId: "pay_123", paymentMethod: "creditcard/mada" });
    expect(result.activated).toBe(true);
    // Same plan, still paid up -> the new month starts where the old one ended.
    expect(result.periodStart).toBe(paidThrough);

    const payment = await prisma.subscriptionPayment.findUnique({ where: { id: `pay-${tenantId}` } });
    expect(payment).toMatchObject({ status: "مكتمل", gateway: "moyasar", gatewayStatus: "paid", gatewayPaymentId: "pay_123", paymentMethod: "creditcard/mada", periodStart: paidThrough });
    expect((payment?.periodEnd ?? "") > paidThrough).toBe(true);
    expect(payment?.completedAt).not.toBe("");

    const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
    expect(subscription).toMatchObject({ status: "نشط", renewalAt: payment?.periodEnd });
  });

  it("keeps an admin-raised employee limit on a same-plan renewal but applies a plan change exactly", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { applyConfirmedSubscriptionPayment } = await import("../lib/subscriptions");
    await ensureSchema();

    const tenantId = "tenant-ledger-custom-limit";
    const now = new Date().toISOString();
    await prisma.subscription.create({
      data: { id: `sub-${tenantId}`, tenantId, companyName: "Limit Co", ownerName: "Owner", ownerEmail: "limit@ledger.example", plan: "باقة النمو", status: "نشط", employeeLimit: 12, amount: 499, billingCycle: "شهري", renewalAt: "", createdAt: now, updatedAt: now }
    });
    await prisma.subscriptionPayment.create({
      data: { id: `pay-same-${tenantId}`, tenantId, amount: 499, amountHalalas: 49900, status: "قيد الانتظار", moyasarId: "inv_same", paymentUrl: "", createdAt: now, planName: "باقة النمو", planEmployeeLimit: 3 }
    });
    await applyConfirmedSubscriptionPayment(`pay-same-${tenantId}`);
    expect(await prisma.subscription.findUnique({ where: { tenantId } })).toMatchObject({ plan: "باقة النمو", employeeLimit: 12 });

    await prisma.subscriptionPayment.create({
      data: { id: `pay-change-${tenantId}`, tenantId, amount: 999, amountHalalas: 99900, status: "قيد الانتظار", moyasarId: "inv_change", paymentUrl: "", createdAt: now, planName: "باقة الأعمال", planEmployeeLimit: 10 }
    });
    await applyConfirmedSubscriptionPayment(`pay-change-${tenantId}`);
    expect(await prisma.subscription.findUnique({ where: { tenantId } })).toMatchObject({ plan: "باقة الأعمال", employeeLimit: 10 });
  });

  it("credits campaign messages exactly once and arms the low-balance baseline", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { applyConfirmedCampaignPayment } = await import("../lib/subscriptions");
    await ensureSchema();

    const tenantId = "tenant-ledger-topup";
    await prisma.campaignBalance.create({ data: { tenantId, balance: 120, lastTopUpAmount: 0, updatedAt: new Date().toISOString() } });
    await prisma.campaignPayment.create({
      data: { id: `pay-${tenantId}`, tenantId, messages: 5000, amount: 150, amountHalalas: 15000, status: "قيد الانتظار", moyasarId: "inv_topup", paymentUrl: "", createdAt: new Date().toISOString() }
    });

    const first = await applyConfirmedCampaignPayment(`pay-${tenantId}`, { gateway: "moyasar", gatewayStatus: "paid", gatewayPaymentId: "pay_t", paymentMethod: "applepay" });
    expect(first).toEqual({ credited: true, messages: 5000 });
    const second = await applyConfirmedCampaignPayment(`pay-${tenantId}`);
    expect(second.credited).toBe(false);

    const balance = await prisma.campaignBalance.findUnique({ where: { tenantId } });
    expect(balance).toMatchObject({ balance: 5120, lastTopUpAmount: 5000 });
    const payment = await prisma.campaignPayment.findUnique({ where: { id: `pay-${tenantId}` } });
    expect(payment).toMatchObject({ status: "مكتمل", gateway: "moyasar", gatewayPaymentId: "pay_t", paymentMethod: "applepay" });
  });

  it("marks failed and expired outcomes only on pending rows, refunds only on completed rows", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { markPaymentOutcome, applyConfirmedSubscriptionPayment } = await import("../lib/subscriptions");
    await ensureSchema();

    const tenantId = "tenant-ledger-outcomes";
    const now = new Date().toISOString();
    await prisma.userAccount.create({ data: { id: `user-${tenantId}`, name: "Outcome Owner", email: "outcome@ledger.example", passwordHash: "x", role: "مالك الحساب", tenantId, createdAt: now } });
    await prisma.subscriptionPayment.create({ data: { id: `pay-fail-${tenantId}`, tenantId, amount: 249, amountHalalas: 24900, status: "قيد الانتظار", moyasarId: "inv_fail", paymentUrl: "", createdAt: now } });
    await prisma.subscriptionPayment.create({ data: { id: `pay-ok-${tenantId}`, tenantId, amount: 249, amountHalalas: 24900, status: "قيد الانتظار", moyasarId: "inv_ok", paymentUrl: "", createdAt: now, planName: "باقة البداية", planEmployeeLimit: 1 } });

    expect((await markPaymentOutcome("subscription", `pay-fail-${tenantId}`, "failed", { gatewayStatus: "failed", failureReason: "DECLINED" })).changed).toBe(true);
    const failed = await prisma.subscriptionPayment.findUnique({ where: { id: `pay-fail-${tenantId}` } });
    expect(failed).toMatchObject({ status: "فشل", gatewayStatus: "failed", failureReason: "DECLINED" });
    expect(failed?.failedAt).not.toBe("");
    // A failed row can't be refunded (it was never completed).
    expect((await markPaymentOutcome("subscription", `pay-fail-${tenantId}`, "refunded")).changed).toBe(false);

    await applyConfirmedSubscriptionPayment(`pay-ok-${tenantId}`, { gateway: "moyasar" });
    // A completed row can't retroactively fail or expire...
    expect((await markPaymentOutcome("subscription", `pay-ok-${tenantId}`, "failed")).changed).toBe(false);
    expect((await markPaymentOutcome("subscription", `pay-ok-${tenantId}`, "expired")).changed).toBe(false);
    // ...but it can be refunded, which raises an admin alert instead of revoking access.
    expect((await markPaymentOutcome("subscription", `pay-ok-${tenantId}`, "refunded", { gatewayStatus: "refunded" })).changed).toBe(true);
    expect((await prisma.subscriptionPayment.findUnique({ where: { id: `pay-ok-${tenantId}` } }))?.status).toBe("مسترد");
    expect((await prisma.subscription.findUnique({ where: { tenantId } }))?.status).toBe("نشط");
    const alert = await prisma.adminLog.findFirst({ where: { clientId: tenantId, level: "تنبيه" } });
    expect(alert?.message).toContain("استرداد");
  });

  it("stores manual admin top-ups with a manual gateway", async () => {
    const { prisma } = await import("../lib/prisma");
    const { addManualCampaignBalance } = await import("../lib/campaign-engine");
    const payment = await addManualCampaignBalance("tenant-ledger-manual", 2000, 60);
    expect(payment).toMatchObject({ status: "مكتمل", gateway: "manual", initiatedBy: "admin", amountHalalas: 6000 });
    expect(await prisma.campaignBalance.findUnique({ where: { tenantId: "tenant-ledger-manual" } })).toMatchObject({ balance: 2000, lastTopUpAmount: 2000 });
  });
});

describe("Moyasar webhook processing", () => {
  function mockInvoiceFetch(invoice: Record<string, unknown>) {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(invoice), { status: 200 })));
  }

  it("activates the subscription only after re-fetching a paid invoice whose amount matches", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { processMoyasarInvoiceWebhook } = await import("../lib/moyasar-webhook");
    await ensureSchema();

    const tenantId = "tenant-webhook-paid";
    const now = new Date().toISOString();
    await prisma.userAccount.create({ data: { id: `user-${tenantId}`, name: "Webhook Owner", email: "webhook@ledger.example", passwordHash: "x", role: "مالك الحساب", tenantId, createdAt: now } });
    await prisma.subscriptionPayment.create({ data: { id: `pay-${tenantId}`, tenantId, amount: 499, amountHalalas: 49900, status: "قيد الانتظار", moyasarId: "inv_wh_paid", paymentUrl: "", createdAt: now, planName: "باقة النمو", planEmployeeLimit: 3 } });

    // Webhook body claims "paid" but the ledger must only trust the re-fetch.
    mockInvoiceFetch({ id: "inv_wh_paid", status: "initiated", amount: 49900, currency: "SAR", payments: [] });
    let result = await processMoyasarInvoiceWebhook("subscription", { id: "inv_wh_paid", status: "paid" });
    expect(result.body).toMatchObject({ skipped: true, reason: "not_final" });
    expect(await prisma.subscription.findUnique({ where: { tenantId } })).toBeNull();

    mockInvoiceFetch({ id: "inv_wh_paid", status: "paid", amount: 49900, currency: "SAR", payments: [{ id: "pay_wh", status: "paid", amount: 49900, source: { type: "creditcard", company: "mada", message: "APPROVED" } }] });
    result = await processMoyasarInvoiceWebhook("subscription", { type: "payment_paid", data: { id: "pay_wh", invoice_id: "inv_wh_paid" } });
    expect(result).toMatchObject({ httpStatus: 200, body: { ok: true, outcome: "completed" } });
    expect(await prisma.subscription.findUnique({ where: { tenantId } })).toMatchObject({ status: "نشط", plan: "باقة النمو", employeeLimit: 3 });
    expect(await prisma.subscriptionPayment.findUnique({ where: { id: `pay-${tenantId}` } })).toMatchObject({ status: "مكتمل", gatewayPaymentId: "pay_wh", paymentMethod: "creditcard/mada" });

    // Redelivery is a no-op.
    result = await processMoyasarInvoiceWebhook("subscription", { id: "inv_wh_paid" });
    expect(result.body).toMatchObject({ alreadyProcessed: true });
  });

  it("refuses to activate a paid invoice whose amount does not match the staged payment", async () => {
    const { prisma } = await import("../lib/prisma");
    const { processMoyasarInvoiceWebhook } = await import("../lib/moyasar-webhook");

    const tenantId = "tenant-webhook-mismatch";
    await prisma.subscriptionPayment.create({ data: { id: `pay-${tenantId}`, tenantId, amount: 499, amountHalalas: 49900, status: "قيد الانتظار", moyasarId: "inv_wh_mismatch", paymentUrl: "", createdAt: new Date().toISOString(), planName: "باقة النمو", planEmployeeLimit: 3 } });
    mockInvoiceFetch({ id: "inv_wh_mismatch", status: "paid", amount: 100, currency: "SAR", payments: [] });

    const result = await processMoyasarInvoiceWebhook("subscription", { id: "inv_wh_mismatch" });
    expect(result.body).toMatchObject({ skipped: true, reason: "amount_mismatch" });
    expect((await prisma.subscriptionPayment.findUnique({ where: { id: `pay-${tenantId}` } }))?.status).toBe("قيد الانتظار");
    expect(await prisma.subscription.findUnique({ where: { tenantId } })).toBeNull();
    expect(await prisma.adminLog.findFirst({ where: { clientId: tenantId, level: "خطأ" } })).not.toBeNull();
  });

  it("credits campaign messages from a paid top-up invoice and records failures", async () => {
    const { prisma } = await import("../lib/prisma");
    const { processMoyasarInvoiceWebhook } = await import("../lib/moyasar-webhook");

    const tenantId = "tenant-webhook-topup";
    const now = new Date().toISOString();
    await prisma.campaignPayment.create({ data: { id: `pay-a-${tenantId}`, tenantId, messages: 1000, amount: 30, amountHalalas: 3000, status: "قيد الانتظار", moyasarId: "inv_wh_topup", paymentUrl: "", createdAt: now } });
    await prisma.campaignPayment.create({ data: { id: `pay-b-${tenantId}`, tenantId, messages: 1000, amount: 30, amountHalalas: 3000, status: "قيد الانتظار", moyasarId: "inv_wh_topup_failed", paymentUrl: "", createdAt: now } });

    mockInvoiceFetch({ id: "inv_wh_topup", status: "paid", amount: 3000, currency: "SAR", payments: [{ id: "pay_c", status: "paid", amount: 3000, source: { type: "stcpay", message: "APPROVED" } }] });
    expect((await processMoyasarInvoiceWebhook("campaign_topup", { id: "inv_wh_topup" })).body).toMatchObject({ ok: true, outcome: "completed" });
    expect(await prisma.campaignBalance.findUnique({ where: { tenantId } })).toMatchObject({ balance: 1000, lastTopUpAmount: 1000 });

    mockInvoiceFetch({ id: "inv_wh_topup_failed", status: "failed", amount: 3000, currency: "SAR", payments: [{ id: "pay_d", status: "failed", amount: 3000, source: { type: "creditcard", company: "visa", message: "3-D Secure failed" } }] });
    expect((await processMoyasarInvoiceWebhook("campaign_topup", { id: "inv_wh_topup_failed" })).body).toMatchObject({ ok: true, outcome: "failed" });
    expect(await prisma.campaignPayment.findUnique({ where: { id: `pay-b-${tenantId}` } })).toMatchObject({ status: "فشل", failureReason: "3-D Secure failed", gatewayPaymentId: "pay_d" });
    expect((await prisma.campaignBalance.findUnique({ where: { tenantId } }))?.balance).toBe(1000);
  });

  it("rejects a present-but-wrong secret_token and ignores unknown invoices", async () => {
    const { processMoyasarInvoiceWebhook } = await import("../lib/moyasar-webhook");
    vi.stubEnv("MOYASAR_WEBHOOK_SECRET", "expected-secret");
    expect((await processMoyasarInvoiceWebhook("subscription", { secret_token: "wrong", id: "inv_x" })).httpStatus).toBe(401);
    expect((await processMoyasarInvoiceWebhook("subscription", { id: "inv_does_not_exist" })).body).toMatchObject({ skipped: true, reason: "unknown_invoice" });
    expect((await processMoyasarInvoiceWebhook("subscription", {})).body).toMatchObject({ skipped: true, reason: "no_invoice_id" });
  });
});

describe("stale pending payment reconciliation", () => {
  function mockInvoiceMissPaymentHit(payment: Record<string, unknown>) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/v1/invoices/")) return new Response("Not Found", { status: 404 });
      return new Response(JSON.stringify(payment), { status: 200 });
    }));
  }

  it("falls back to a direct Payment lookup when a stale row's moyasarId is a Payment id, not an invoice id", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { reconcileStalePendingPayments } = await import("../lib/subscriptions");
    await ensureSchema();

    const tenantId = "tenant-reconcile-embedded";
    const now = new Date().toISOString();
    // The embedded checkout (app/api/billing/confirm-payment) writes the raw
    // Moyasar Payment id straight into moyasarId as soon as on_completed
    // fires - even for a row still pending an out-of-band 3-D-Secure return.
    // A stale sweep must not treat a 404 on the INVOICE endpoint as proof
    // the payment doesn't exist.
    const staleCreatedAt = new Date(Date.now() - 25 * 3_600_000).toISOString();
    await prisma.userAccount.create({ data: { id: `user-${tenantId}`, name: "Reconcile Owner", email: "reconcile@ledger.example", passwordHash: "x", role: "مالك الحساب", tenantId, createdAt: now } });
    await prisma.subscriptionPayment.create({
      data: { id: `pay-${tenantId}`, tenantId, amount: 499, amountHalalas: 49900, status: "قيد الانتظار", moyasarId: "pay_embedded_3ds", paymentUrl: "", createdAt: staleCreatedAt, planName: "باقة النمو", planEmployeeLimit: 3 }
    });

    mockInvoiceMissPaymentHit({ id: "pay_embedded_3ds", status: "paid", amount: 49900, currency: "SAR", source: { type: "creditcard", company: "mada", message: "APPROVED" } });

    const result = await reconcileStalePendingPayments(24 * 3_600_000);
    expect(result.reconciled).toBe(1);
    expect(await prisma.subscriptionPayment.findUnique({ where: { id: `pay-${tenantId}` } })).toMatchObject({ status: "مكتمل", gatewayPaymentId: "pay_embedded_3ds", paymentMethod: "creditcard/mada" });
    expect(await prisma.subscription.findUnique({ where: { tenantId } })).toMatchObject({ status: "نشط", plan: "باقة النمو" });
  });

  it("never enables auto-renew from a stale-payment sweep, even when Moyasar's response carries a card token", async () => {
    // Regression test for a real bug: MoyasarPayForm requests tokenization
    // on every subscription card payment regardless of the "save my card"
    // checkbox, so a token can come back on the gateway response whether or
    // not the payer actually opted in. The stale-payment reconciler has no
    // way to know what the payer chose (unlike confirm-payment, which reads
    // an explicit enableAutoRenew from the client) - it must never enroll a
    // card just because Moyasar happened to include a token.
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { reconcileStalePendingPayments } = await import("../lib/subscriptions");
    await ensureSchema();

    const tenantId = "tenant-reconcile-no-consent";
    const now = new Date().toISOString();
    const staleCreatedAt = new Date(Date.now() - 25 * 3_600_000).toISOString();
    await prisma.userAccount.create({ data: { id: `user-${tenantId}`, name: "No Consent Owner", email: "noconsent@ledger.example", passwordHash: "x", role: "مالك الحساب", tenantId, createdAt: now } });
    await prisma.subscriptionPayment.create({
      data: { id: `pay-${tenantId}`, tenantId, amount: 499, amountHalalas: 49900, status: "قيد الانتظار", moyasarId: "pay_unchecked_box", paymentUrl: "", createdAt: staleCreatedAt, planName: "باقة النمو", planEmployeeLimit: 3 }
    });

    mockInvoiceMissPaymentHit({ id: "pay_unchecked_box", status: "paid", amount: 49900, currency: "SAR", source: { type: "creditcard", company: "visa", token: "tok_should_never_be_saved", number: "400000********4242", message: "APPROVED" } });

    const result = await reconcileStalePendingPayments(24 * 3_600_000);
    expect(result.reconciled).toBe(1);
    const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
    expect(subscription?.autoRenewEnabled).toBe(0);
    expect(subscription?.savedCardToken).toBe("");
  });

  it("expires a stale row when neither the invoice nor the Payment endpoint knows it", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { reconcileStalePendingPayments } = await import("../lib/subscriptions");
    await ensureSchema();

    const tenantId = "tenant-reconcile-abandoned";
    const staleCreatedAt = new Date(Date.now() - 25 * 3_600_000).toISOString();
    await prisma.subscriptionPayment.create({
      data: { id: `pay-${tenantId}`, tenantId, amount: 499, amountHalalas: 49900, status: "قيد الانتظار", moyasarId: "pay_never_attempted", paymentUrl: "", createdAt: staleCreatedAt }
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Not Found", { status: 404 })));

    const result = await reconcileStalePendingPayments(24 * 3_600_000);
    expect(result.expired).toBe(1);
    expect((await prisma.subscriptionPayment.findUnique({ where: { id: `pay-${tenantId}` } }))?.status).toBe("منتهي الصلاحية");
  });
});

describe("payment callback origin", () => {
  it("never derives gateway URLs from the request and falls back per environment", async () => {
    const { getPaymentCallbackOrigin } = await import("../lib/app-url");
    vi.stubEnv("APP_URL", "https://pay.example.com/");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    expect(getPaymentCallbackOrigin()).toBe("https://pay.example.com");
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(getPaymentCallbackOrigin()).toBe("https://linklysa.io");
    vi.stubEnv("NODE_ENV", "development");
    expect(getPaymentCallbackOrigin()).toBe("http://localhost:3000");
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("NODE_ENV", "test");
  });
});

describe("subscription access grace period", () => {
  it("locks an overdue active subscription only when SUBSCRIPTION_GRACE_DAYS is set and exceeded", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { getSubscriptionAccess } = await import("../lib/auth");
    await ensureSchema();

    const tenantId = "tenant-grace";
    const now = new Date().toISOString();
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
    await prisma.subscription.create({ data: { id: `sub-${tenantId}`, tenantId, companyName: "Grace Co", ownerName: "Owner", ownerEmail: "grace@ledger.example", plan: "باقة النمو", status: "نشط", employeeLimit: 3, amount: 499, billingCycle: "شهري", renewalAt: tenDaysAgo, createdAt: now, updatedAt: now } });

    vi.stubEnv("SUBSCRIPTION_GRACE_DAYS", "");
    expect(await getSubscriptionAccess(tenantId)).toMatchObject({ expired: false, overdue: true });
    vi.stubEnv("SUBSCRIPTION_GRACE_DAYS", "30");
    expect(await getSubscriptionAccess(tenantId)).toMatchObject({ expired: false, overdue: true });
    vi.stubEnv("SUBSCRIPTION_GRACE_DAYS", "7");
    expect(await getSubscriptionAccess(tenantId)).toMatchObject({ expired: true, overdue: true });
    vi.stubEnv("SUBSCRIPTION_GRACE_DAYS", "");
  });
});

describe("subscription auto-renewal", () => {
  async function seedAutoRenewSubscription(tenantId: string, overrides: Partial<{ autoRenewFailCount: number; renewalAt: string }> = {}) {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    await ensureSchema();
    await prisma.plan.upsert({
      where: { id: "plan-autorenew-test" },
      update: {},
      create: { id: "plan-autorenew-test", name: "باقة النمو الاختبارية", monthlyPrice: 199, employeeLimit: 3, active: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
    });
    const now = new Date().toISOString();
    const overdue = overrides.renewalAt ?? new Date(Date.now() - 60_000).toISOString();
    await prisma.subscription.create({
      data: {
        id: `sub-${tenantId}`,
        tenantId,
        companyName: "Auto Renew Co",
        ownerName: "Owner",
        ownerEmail: "owner@autorenew.example",
        plan: "باقة النمو الاختبارية",
        status: "نشط",
        employeeLimit: 3,
        amount: 199,
        billingCycle: "شهري",
        renewalAt: overdue,
        createdAt: now,
        updatedAt: now,
        autoRenewEnabled: 1,
        savedCardToken: "tok_test_123",
        savedCardLast4: "4242",
        savedCardBrand: "visa",
        autoRenewFailCount: overrides.autoRenewFailCount ?? 0
      }
    });
    await prisma.userAccount.create({
      data: { id: `user-${tenantId}`, name: "Owner", email: `owner-${tenantId}@autorenew.example`, passwordHash: "x", role: "مالك الحساب", tenantId, createdAt: now }
    });
  }

  it("charges the saved token and extends the subscription on success", async () => {
    const { prisma } = await import("../lib/prisma");
    const { attemptAutoRenewals } = await import("../lib/subscriptions");
    const tenantId = "tenant-autorenew-success";
    await seedAutoRenewSubscription(tenantId);

    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      expect(String(url)).toContain("api.moyasar.com/v1/payments");
      return new Response(JSON.stringify({ id: "pay_autorenew_1", status: "paid", amount: 19900, currency: "SAR", source: { type: "token", token: "tok_test_123", company: "visa" } }), { status: 200 });
    }));

    const result = await attemptAutoRenewals("https://app.example");
    expect(result).toEqual({ charged: 1, failed: 0 });

    const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
    expect(subscription?.autoRenewFailCount).toBe(0);
    expect(subscription?.autoRenewEnabled).toBe(1);
    expect(new Date(subscription?.renewalAt ?? "").getTime()).toBeGreaterThan(Date.now());

    const payment = await prisma.subscriptionPayment.findFirst({ where: { tenantId, initiatedBy: "system" } });
    expect(payment).toMatchObject({ status: "مكتمل", amount: 199, moyasarId: "pay_autorenew_1" });
  });

  it("increments the failure count without disabling auto-renew before the cap", async () => {
    const { prisma } = await import("../lib/prisma");
    const { attemptAutoRenewals } = await import("../lib/subscriptions");
    const tenantId = "tenant-autorenew-fail-once";
    await seedAutoRenewSubscription(tenantId);

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "pay_declined", status: "failed", source: { message: "Card declined" } }), { status: 200 })));

    const result = await attemptAutoRenewals("https://app.example");
    expect(result).toEqual({ charged: 0, failed: 1 });

    const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
    expect(subscription?.autoRenewFailCount).toBe(1);
    expect(subscription?.autoRenewEnabled).toBe(1);
    expect(subscription?.savedCardToken).toBe("tok_test_123");

    // This tenant is still "due" (renewalAt didn't move on a failed charge)
    // and under the fail cap, so it would otherwise keep getting reprocessed
    // by every later test's attemptAutoRenewals call in this file - disable
    // it now the same way the real cron eventually would, to keep the other
    // tests' result totals exact to their own tenant.
    await prisma.subscription.update({ where: { tenantId }, data: { autoRenewEnabled: 0 } });
  });

  it("retries a declined renewal once a day and disables auto-renew on the third failure", async () => {
    const { prisma } = await import("../lib/prisma");
    const { attemptAutoRenewals } = await import("../lib/subscriptions");
    const tenantId = "tenant-autorenew-retry";
    await seedAutoRenewSubscription(tenantId);

    const fetchSpy = vi.fn(async (url: string) => String(url).includes("api.moyasar.com")
      ? new Response(JSON.stringify({ id: "pay_declined", status: "failed", source: { message: "Card declined" } }), { status: 200 })
      : new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    const charges = () => fetchSpy.mock.calls.filter(([url]) => String(url).includes("api.moyasar.com")).length;
    const aDayPasses = async () => {
      for (const row of await prisma.subscriptionPayment.findMany({ where: { tenantId } })) {
        await prisma.subscriptionPayment.update({ where: { id: row.id }, data: { createdAt: new Date(new Date(row.createdAt).getTime() - 25 * 3_600_000).toISOString() } });
      }
    };

    expect(await attemptAutoRenewals("https://app.example")).toEqual({ charged: 0, failed: 1 });
    // The cron runs every few minutes - the card must not be hit again the same day.
    expect(await attemptAutoRenewals("https://app.example")).toEqual({ charged: 0, failed: 0 });
    expect(charges()).toBe(1);

    await aDayPasses();
    expect(await attemptAutoRenewals("https://app.example")).toEqual({ charged: 0, failed: 1 });
    await aDayPasses();
    expect(await attemptAutoRenewals("https://app.example")).toEqual({ charged: 0, failed: 1 });
    expect(charges()).toBe(3);

    const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
    expect(subscription).toMatchObject({ autoRenewFailCount: 3, autoRenewEnabled: 0, savedCardToken: "" });
    expect(await prisma.subscriptionPayment.count({ where: { tenantId } })).toBe(3);
  });

  it("disables auto-renew and clears the saved card once the failure cap is reached", async () => {
    const { prisma } = await import("../lib/prisma");
    const { attemptAutoRenewals } = await import("../lib/subscriptions");
    const tenantId = "tenant-autorenew-cap";
    await seedAutoRenewSubscription(tenantId, { autoRenewFailCount: 2 });

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "invalid token" }), { status: 422 })));

    const result = await attemptAutoRenewals("https://app.example");
    expect(result).toEqual({ charged: 0, failed: 1 });

    const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
    expect(subscription?.autoRenewFailCount).toBe(3);
    expect(subscription?.autoRenewEnabled).toBe(0);
    expect(subscription?.savedCardToken).toBe("");
  });

  it("fails loudly instead of silently skipping when the subscription's plan is deactivated or renamed", async () => {
    const { prisma } = await import("../lib/prisma");
    const { attemptAutoRenewals } = await import("../lib/subscriptions");
    const tenantId = "tenant-autorenew-missing-plan";
    await seedAutoRenewSubscription(tenantId);
    await prisma.subscription.update({ where: { tenantId }, data: { plan: "باقة محذوفة لا وجود لها" } });

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await attemptAutoRenewals("https://app.example");
    expect(result).toEqual({ charged: 0, failed: 1 });
    expect(fetchSpy).not.toHaveBeenCalled();

    const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
    expect(subscription?.autoRenewFailCount).toBe(1);
    expect(subscription?.autoRenewEnabled).toBe(1);

    // dueSubscriptions is a global (unscoped by tenant) query - this row
    // would otherwise still be "due" with a permanently-missing plan and
    // get reprocessed (incrementing failed again) by every later test's
    // attemptAutoRenewals call in this file. See the identical cleanup a
    // few tests up for the same reason.
    await prisma.subscription.update({ where: { tenantId }, data: { autoRenewEnabled: 0 } });
  });

  it("never double-charges when a payment row for the same renewal period already exists (concurrent-run guard)", async () => {
    const { prisma } = await import("../lib/prisma");
    const { attemptAutoRenewals } = await import("../lib/subscriptions");
    const tenantId = "tenant-autorenew-race";
    await seedAutoRenewSubscription(tenantId);
    const subscription = await prisma.subscription.findUnique({ where: { tenantId } });

    // Simulates a concurrent/retried cron invocation that already claimed
    // this exact renewal period by creating the deterministic payment row
    // first - attemptAutoRenewals must recognize the id collision and skip
    // this subscription rather than charging it a second time.
    await prisma.subscriptionPayment.create({
      data: {
        id: `sub-pay-autorenew-${tenantId}-${subscription?.renewalAt}`,
        tenantId,
        amount: 199,
        amountHalalas: 19900,
        status: "قيد الانتظار",
        createdAt: new Date().toISOString(),
        planName: "باقة النمو الاختبارية",
        planEmployeeLimit: 3,
        gateway: "moyasar",
        gatewayStatus: "initiated",
        initiatedBy: "system"
      }
    });

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await attemptAutoRenewals("https://app.example");
    expect(result).toEqual({ charged: 0, failed: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Same cross-test pollution reason as the other cleanups in this
    // describe block - this row is still "due" and would otherwise keep
    // getting silently re-skipped (harmlessly, but needlessly) by every
    // later test's attemptAutoRenewals call.
    await prisma.subscription.update({ where: { tenantId }, data: { autoRenewEnabled: 0 } });
  });

  it("keeps a renewal without a clear answer pending, then retries it once it is settled as unpaid", async () => {
    const { prisma } = await import("../lib/prisma");
    const { attemptAutoRenewals } = await import("../lib/subscriptions");
    const { markPaymentOutcome } = await import("../lib/subscriptions");
    const tenantId = "tenant-autorenew-lost";
    await seedAutoRenewSubscription(tenantId);
    const failCount = async () => (await prisma.subscription.findUnique({ where: { tenantId } }))?.autoRenewFailCount;
    const rows = () => prisma.subscriptionPayment.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });

    // The connection drops, then a server error: neither may count as refused, and the card is not charged again.
    const gateway = vi.fn(async (): Promise<Response> => { throw new TypeError("fetch failed"); });
    vi.stubGlobal("fetch", gateway);
    expect(await attemptAutoRenewals("https://app.example")).toEqual({ charged: 0, failed: 0 });
    expect(await attemptAutoRenewals("https://app.example")).toEqual({ charged: 0, failed: 0 });
    expect(gateway).toHaveBeenCalledTimes(1);
    expect(await failCount()).toBe(0);
    expect((await rows()).map((row) => row.status)).toEqual(["قيد الانتظار"]);

    // A day later the reconciler finds no payment for it.
    const [lost] = await rows();
    await prisma.subscriptionPayment.update({ where: { id: lost.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000).toISOString() } });
    await markPaymentOutcome("subscription", lost.id, "expired");
    gateway.mockImplementation(async () => new Response(JSON.stringify({ id: "pay_after_loss", status: "paid", amount: 19900, currency: "SAR", source: { type: "token", token: "tok_test_123", company: "visa" } }), { status: 201 }));
    expect(await attemptAutoRenewals("https://app.example")).toEqual({ charged: 0, failed: 1 });
    expect(await attemptAutoRenewals("https://app.example")).toEqual({ charged: 1, failed: 0 });
    expect(await failCount()).toBe(0);
    expect((await rows()).map((row) => row.status)).toEqual(["منتهي الصلاحية", "مكتمل"]);
  });

  it("treats a gateway server error as unknown, and one client's own error does not stop the next client", async () => {
    const { prisma } = await import("../lib/prisma");
    const { attemptAutoRenewals } = await import("../lib/subscriptions");
    const { chargeSavedCard } = await import("../lib/moyasar");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad gateway", { status: 502 })));
    expect(await chargeSavedCard({ token: "t", amountHalalas: 100, description: "x" })).toMatchObject({ ok: false, unknown: true });

    await seedAutoRenewSubscription("tenant-autorenew-broken");
    await prisma.subscription.update({ where: { tenantId: "tenant-autorenew-broken" }, data: { savedCardToken: "enc:v1:broken" } });
    await seedAutoRenewSubscription("tenant-autorenew-next");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "pay_next", status: "paid", amount: 19900, currency: "SAR", source: { type: "token", token: "tok_test_123", company: "visa" } }), { status: 201 })));
    const result = await attemptAutoRenewals("https://app.example");
    await prisma.subscription.update({ where: { tenantId: "tenant-autorenew-broken" }, data: { autoRenewEnabled: 0 } });
    expect(result).toEqual({ charged: 1, failed: 0 });
  });

  it("skips a subscription whose renewalAt hasn't arrived yet", async () => {
    const { prisma } = await import("../lib/prisma");
    const { attemptAutoRenewals } = await import("../lib/subscriptions");
    const tenantId = "tenant-autorenew-not-due";
    await seedAutoRenewSubscription(tenantId, { renewalAt: new Date(Date.now() + 10 * 86_400_000).toISOString() });

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await attemptAutoRenewals("https://app.example");
    expect(result).toEqual({ charged: 0, failed: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();

    const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
    expect(subscription?.autoRenewFailCount).toBe(0);
  });
});
