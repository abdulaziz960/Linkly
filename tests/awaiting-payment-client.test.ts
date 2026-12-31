import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { computeSubscriptionAccess } from "../lib/subscription-access";

vi.mock("../lib/admin-auth", () => ({ requirePlatformAdmin: async () => ({ id: "admin", name: "الأدمن", email: "admin@example.com", tenantId: "t-admin" }) }));
vi.mock("../lib/origin-guard", () => ({ isTrustedOrigin: () => true }));

const testDbPath = join(process.cwd(), "tests", ".tmp-awaiting-payment.db");
const PLAN = "باقة اختبار الانتظار";

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-integration-key-with-at-least-32-characters");
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  const { ensureSchema } = await import("../lib/database");
  const { prisma } = await import("../lib/prisma");
  await ensureSchema();
  const now = new Date().toISOString();
  await prisma.plan.create({ data: { id: "plan-await", name: PLAN, monthlyPrice: 200, employeeLimit: 3, messageQuota: 0, active: 1, createdAt: now, updatedAt: now } });
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

async function create(ownerEmail: string, extra: Record<string, unknown> = {}) {
  const { POST } = await import("../app/api/admin/clients/route");
  const response = await POST(new NextRequest("http://localhost/api/admin/clients", {
    method: "POST",
    body: JSON.stringify({ company: "شركة الانتظار", owner: "سارة", ownerEmail, plan: PLAN, status: "بانتظار الدفع", amount: 200, billingCycle: "شهري", ...extra })
  }));
  return { status: response.status, body: await response.json() };
}

async function activate(activationUrl: string) {
  const { POST } = await import("../app/api/auth/activate/route");
  const token = new URL(activationUrl).searchParams.get("token");
  const response = await POST(new Request("http://localhost/api/auth/activate", { method: "POST", body: JSON.stringify({ token, password: "Await-only-Password-927" }) }));
  return { status: response.status, body: await response.json() };
}

describe("a client the platform team adds, who pays first", () => {
  it("has the dashboard closed whatever the date says", () => {
    expect(computeSubscriptionAccess({ status: "بانتظار الدفع", renewalAt: "2099-01-01" }, Date.now(), null)).toMatchObject({ expired: true, overdue: false });
  });

  it("goes to pay after activating, and joins the payments only once paid", async () => {
    const { prisma } = await import("../lib/prisma");
    const { applyConfirmedSubscriptionPayment, getSubscriptionPayments } = await import("../lib/subscriptions");
    const created = await create("await-one@example.com");
    expect(created.status).toBe(200);
    const { tenantId } = created.body.data.subscription;
    expect(created.body.data.subscription).toMatchObject({ status: "بانتظار الدفع", amount: 200, billingCycle: "شهري", customPrice: 0 });
    expect(await prisma.subscriptionPayment.count({ where: { tenantId } })).toBe(0);

    const activated = await activate(created.body.data.inviteDelivery.activationUrl);
    expect(activated).toMatchObject({ status: 200, body: { next: "/billing?start=1" } });

    const now = new Date().toISOString();
    await prisma.subscriptionPayment.create({ data: { id: "pay-await", tenantId, amount: 200, amountHalalas: 23000, status: "قيد الانتظار", createdAt: now, planName: PLAN, planEmployeeLimit: 3, billingCycle: "شهري", initiatedBy: "owner" } });
    const ids = async (options?: { includeUnpaidNewClients: boolean }) => (await getSubscriptionPayments(options)).map((row) => row.id);
    expect(await ids()).not.toContain("pay-await");
    expect(await ids({ includeUnpaidNewClients: true })).toContain("pay-await");

    expect((await applyConfirmedSubscriptionPayment("pay-await")).activated).toBe(true);
    expect(await ids()).toContain("pay-await");
    const paid = await prisma.subscription.findUniqueOrThrow({ where: { tenantId } });
    expect(paid.status).toBe("نشط");
    // The period starts with the payment, not with the day the client was added.
    expect(Date.parse(paid.renewalAt)).toBeGreaterThan(Date.now() + 26 * 86_400_000);
  });

  it("keeps an edited price as the price this client pays for the cycle", async () => {
    const monthly = await create("await-two@example.com", { amount: 150 });
    expect(monthly.body.data.subscription).toMatchObject({ amount: 150, customPrice: 150, customPriceCycle: "شهري", customPricePlan: PLAN });
    const { priceForCycle } = await import("../lib/billing-pricing");
    const yearly = await create("await-three@example.com", { amount: 150, billingCycle: "سنوي" });
    expect(yearly.body.data.subscription).toMatchObject({ customPrice: priceForCycle(150, "سنوي"), customPriceCycle: "سنوي" });
  });

  it("refuses a cycle that cannot be bought, and no price", async () => {
    expect((await create("await-four@example.com", { billingCycle: "تجربة 3 أيام" })).status).toBe(400);
    expect((await create("await-five@example.com", { amount: 0 })).status).toBe(400);
  });

  it("leaves a trial client as before", async () => {
    const trial = await create("await-six@example.com", { status: "تجربة", billingCycle: "تجربة 3 أيام" });
    expect(trial.body.data.subscription.status).toBe("تجربة");
    expect((await activate(trial.body.data.inviteDelivery.activationUrl)).body.next).toBeUndefined();
  });
});
