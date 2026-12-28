import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-pending-payment-confirm.db");
const tenantId = "tenant-pending-confirm";
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

type Gateway = { id: string; status: string; amount: number; row: string };

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("MOYASAR_SECRET_KEY", "sk_test_unit");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
});

beforeEach(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.campaignPayment.deleteMany({ where: { tenantId } });
  await prisma.subscriptionPayment.deleteMany({ where: { tenantId } });
  await prisma.campaignBalance.deleteMany({ where: { tenantId } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

/** Moyasar's list endpoint. `filters: false` answers with every payment, as if the metadata filter were ignored. */
function mockMoyasar(payments: Gateway[], { filters = true } = {}) {
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(String(input));
    if (url.pathname !== "/v1/payments") return new Response("Not Found", { status: 404 });
    const row = url.searchParams.get("metadata[payment_id]");
    const list = payments.filter((payment) => !filters || payment.row === row);
    return Response.json({
      payments: list.map(({ id, status, amount, row: paymentId }) => ({ id, status, amount, currency: "SAR", metadata: { payment_id: paymentId }, source: { type: "creditcard", company: "mada" } })),
      meta: { current_page: 1 }
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function topUp(id: string, createdAt: string, extra: { moyasarId?: string } = {}) {
  const { prisma } = await import("../lib/prisma");
  await prisma.campaignPayment.create({ data: { id, tenantId, messages: 10_000, amount: 500, amountHalalas: 57_500, status: "قيد الانتظار", createdAt, gateway: "moyasar", ...extra } });
}

async function state(id: string) {
  const { prisma } = await import("../lib/prisma");
  const [row, balance] = await Promise.all([prisma.campaignPayment.findUnique({ where: { id } }), prisma.campaignBalance.findUnique({ where: { tenantId } })]);
  return { status: row?.status, moyasarId: row?.moyasarId, balance: balance?.balance ?? 0 };
}

describe("a top-up paid by a customer whose browser never came back", () => {
  it("is credited by the next cron run, once", async () => {
    const { confirmPaidPendingPayments } = await import("../lib/subscriptions");
    await topUp("pay-lost", minutesAgo(5));
    mockMoyasar([{ id: "m-declined", status: "failed", amount: 57_500, row: "pay-lost" }, { id: "m-paid", status: "paid", amount: 57_500, row: "pay-lost" }]);
    expect((await confirmPaidPendingPayments()).confirmed).toBe(1);
    expect(await state("pay-lost")).toEqual({ status: "مكتمل", moyasarId: "m-paid", balance: 10_000 });
    expect((await confirmPaidPendingPayments()).confirmed).toBe(0);
    expect((await state("pay-lost")).balance).toBe(10_000);
  });

  it("is credited once even when two runs overlap", async () => {
    const { confirmPaidPendingPayments } = await import("../lib/subscriptions");
    await topUp("pay-overlap", minutesAgo(5));
    mockMoyasar([{ id: "m-overlap", status: "paid", amount: 57_500, row: "pay-overlap" }]);
    await Promise.all([confirmPaidPendingPayments(), confirmPaidPendingPayments()]);
    expect((await state("pay-overlap")).balance).toBe(10_000);
  });

  it("stays pending while nothing is paid, and is not asked about in its first two minutes", async () => {
    const { confirmPaidPendingPayments } = await import("../lib/subscriptions");
    await topUp("pay-open", minutesAgo(5));
    await topUp("pay-new", minutesAgo(1));
    const fetchMock = mockMoyasar([{ id: "m-open", status: "failed", amount: 57_500, row: "pay-open" }]);
    expect(await confirmPaidPendingPayments()).toEqual({ checked: 1, confirmed: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await state("pay-open")).status).toBe("قيد الانتظار");
  });

  it("never uses a payment made for another row", async () => {
    const { confirmPaidPendingPayments } = await import("../lib/subscriptions");
    await topUp("pay-mine", minutesAgo(5));
    mockMoyasar([{ id: "m-other", status: "paid", amount: 57_500, row: "someone-else" }], { filters: false });
    expect((await confirmPaidPendingPayments()).confirmed).toBe(0);
    expect(await state("pay-mine")).toMatchObject({ status: "قيد الانتظار", balance: 0 });
  });

  it("adds nothing for a different amount, and tells the admin once", async () => {
    const { prisma } = await import("../lib/prisma");
    const { confirmPaidPendingPayments } = await import("../lib/subscriptions");
    await topUp("pay-short", minutesAgo(5));
    mockMoyasar([{ id: "m-short", status: "paid", amount: 100, row: "pay-short" }]);
    await confirmPaidPendingPayments();
    await confirmPaidPendingPayments();
    expect(await state("pay-short")).toMatchObject({ status: "قيد الانتظار", balance: 0 });
    expect(await prisma.adminLog.count({ where: { message: { contains: "m-short" } } })).toBe(1);
  });

  it("is found by the 24-hour sweep instead of expiring", async () => {
    const { reconcileStalePendingPayments } = await import("../lib/subscriptions");
    await topUp("pay-old", minutesAgo(25 * 60));
    mockMoyasar([{ id: "m-old", status: "paid", amount: 57_500, row: "pay-old" }]);
    expect((await reconcileStalePendingPayments()).reconciled).toBe(1);
    expect(await state("pay-old")).toMatchObject({ status: "مكتمل", balance: 10_000 });
  });

  it("does not expire while Moyasar cannot be asked, and expires once it says nothing was paid", async () => {
    const { reconcileStalePendingPayments } = await import("../lib/subscriptions");
    await topUp("pay-outage", minutesAgo(25 * 60));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await reconcileStalePendingPayments();
    expect((await state("pay-outage")).status).toBe("قيد الانتظار");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    await reconcileStalePendingPayments();
    expect((await state("pay-outage")).status).toBe("قيد الانتظار");
    mockMoyasar([]);
    expect((await reconcileStalePendingPayments()).expired).toBe(1);
  });
});

describe("a subscription paid by a customer whose browser never came back", () => {
  it("is activated without turning on auto-renew", async () => {
    const { prisma } = await import("../lib/prisma");
    const { confirmPaidPendingPayments } = await import("../lib/subscriptions");
    await prisma.userAccount.create({ data: { id: "user-pending-confirm", name: "Owner", email: "owner@pending-confirm.example", passwordHash: "x", role: "مالك الحساب", tenantId, createdAt: minutesAgo(60) } });
    await prisma.subscriptionPayment.create({ data: { id: "sub-pay-lost", tenantId, amount: 499, amountHalalas: 49_900, status: "قيد الانتظار", createdAt: minutesAgo(5), planName: "باقة النمو", planEmployeeLimit: 3, gateway: "moyasar" } });
    mockMoyasar([{ id: "m-sub", status: "paid", amount: 49_900, row: "sub-pay-lost" }]);
    expect((await confirmPaidPendingPayments()).confirmed).toBe(1);
    expect(await prisma.subscriptionPayment.findUnique({ where: { id: "sub-pay-lost" } })).toMatchObject({ status: "مكتمل", moyasarId: "m-sub" });
    expect(await prisma.subscription.findUnique({ where: { tenantId } })).toMatchObject({ status: "نشط", autoRenewEnabled: 0 });
  });
});
