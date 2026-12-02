import { describe, expect, it } from "vitest";
import { prisma } from "../lib/prisma";
import { ensureSchema } from "../lib/database";
import { PAYMENT_STATUS, isStoragePaymentId } from "../lib/payment-status";
import { effectiveCapacityGb, proratedStorageSar, storageOrderOf } from "../lib/storage";
import { cancelStorage, createStoragePayment, extraStorageCharge, findStoragePayment, getStorageAddon, resumeStorage } from "../lib/storage-addon";
import { saveGbPrice, saveStorageCapacities } from "../lib/storage-usage";
import { applyVerifiedGatewayOutcome } from "../lib/subscriptions";

const tenant = `storage-rent-${Date.now()}`;
const planName = `باقة تخزين ${Date.now()}`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function paid(gb: number) {
  const order = await createStoragePayment(tenant, "x", gb);
  if (!order.ok) throw new Error(order.error);
  await applyVerifiedGatewayOutcome("campaign_topup", order.paymentId, "paid");
  return order.paymentId;
}

describe("monthly extra storage", () => {
  it("charges the share of the days left, never under one riyal", () => {
    const now = new Date("2026-01-01T10:00:00Z");
    expect(proratedStorageSar(50, "2026-01-16", now)).toBe(24.66);
    expect(proratedStorageSar(50, "2027-01-01", now)).toBe(600);
    expect(proratedStorageSar(5, "2026-01-02", now)).toBe(1);
    expect(effectiveCapacityGb(0, 10)).toBe(0);
    expect(storageOrderOf("not json").gb).toBe(0);
  });

  it("sells only to a paid running subscription of a package with a size, once a price is set", async () => {
    await ensureSchema();
    const at = new Date().toISOString();
    await prisma.plan.create({ data: { id: `plan-${tenant}`, name: planName, monthlyPrice: 199, employeeLimit: 3, sortOrder: 99, active: 0, allowedChannels: "whatsapp", messageQuota: 0, createdAt: at, updatedAt: at } });
    await prisma.subscription.create({ data: { id: `sub-${tenant}`, tenantId: tenant, companyName: "x", ownerName: "x", ownerEmail: `${tenant}@x.test`, plan: planName, status: "تجربة", employeeLimit: 3, amount: 199, billingCycle: "شهري", renewalAt: day(15), createdAt: at, updatedAt: at } });
    await saveGbPrice(5);
    await saveStorageCapacities({ [planName]: 2 });
    expect((await createStoragePayment(tenant, "x", 10)).ok).toBe(false); // a trial
    await prisma.subscription.update({ where: { tenantId: tenant }, data: { status: "نشط", renewalAt: day(-1) } });
    expect((await createStoragePayment(tenant, "x", 10)).ok).toBe(false); // lapsed
    await prisma.subscription.update({ where: { tenantId: tenant }, data: { renewalAt: day(15) } });
    for (const wrong of [0, -3, 1.5, 100000, "abc"]) expect((await createStoragePayment(tenant, "x", wrong)).ok).toBe(false);
  });

  it("adds the space once when paid, then charges it on every payment of the subscription", async () => {
    // A checkout opened before the storage changed would carry the old total.
    await prisma.subscriptionPayment.create({ data: { id: `open-${tenant}`, tenantId: tenant, amount: 199, status: PAYMENT_STATUS.pending, createdAt: new Date().toISOString(), planName, initiatedBy: "owner" } });
    const order = await createStoragePayment(tenant, "x", 10);
    if (!order.ok) throw new Error(order.error);
    expect(isStoragePaymentId(order.paymentId)).toBe(true);
    const row = await findStoragePayment(tenant, order.paymentId);
    expect(row).toMatchObject({ amount: 24.66, messages: 0 });
    expect(row!.amountHalalas).toBe(2836); // a new customer pays VAT on top
    expect(await findStoragePayment("someone-else", order.paymentId)).toBeNull();
    expect((await getStorageAddon(tenant)).entitledGb).toBe(0);

    await applyVerifiedGatewayOutcome("campaign_topup", order.paymentId, "paid");
    await applyVerifiedGatewayOutcome("campaign_topup", order.paymentId, "paid"); // a redelivered confirmation
    expect(await getStorageAddon(tenant)).toMatchObject({ gb: 10, monthlySar: 50, entitledGb: 10 });
    expect(await prisma.campaignBalance.findUnique({ where: { tenantId: tenant } })).toBeNull();
    expect((await prisma.subscriptionPayment.findUnique({ where: { id: `open-${tenant}` } }))!.status).toBe(PAYMENT_STATUS.expired);
    expect(await extraStorageCharge(tenant, "شهري", planName)).toBe(50);
    expect(await extraStorageCharge(tenant, "سنوي", planName)).toBe(600);
    expect(await extraStorageCharge(tenant, "شهري", "باقة بلا مساحة")).toBe(0);

    // A new price is for new purchases; what was already rented keeps its price.
    await saveGbPrice(8);
    const second = await paid(5);
    expect(await getStorageAddon(tenant)).toMatchObject({ gb: 15, monthlySar: 90 });
    await applyVerifiedGatewayOutcome("campaign_topup", second, "refunded");
    expect(await getStorageAddon(tenant)).toMatchObject({ gb: 10, monthlySar: 50 });
  });

  it("stops charging when cancelled, keeps the space until the paid period ends, and can be taken back", async () => {
    await cancelStorage(tenant);
    expect(await getStorageAddon(tenant)).toMatchObject({ gb: 0, monthlySar: 0, endingGb: 10, entitledGb: 10, endingAt: day(15) });
    expect(await extraStorageCharge(tenant, "شهري", planName)).toBe(0);
    expect(await resumeStorage(tenant)).toMatchObject({ gb: 10, monthlySar: 50, endingGb: 0 });
    await cancelStorage(tenant);
    expect((await getStorageAddon(tenant, new Date(Date.now() + 20 * 86_400_000))).entitledGb).toBe(0);
    // Once the next period is paid without it, taking the cancellation back would give it away: refused.
    await prisma.subscription.update({ where: { tenantId: tenant }, data: { renewalAt: day(45) } });
    expect(await resumeStorage(tenant)).toBeNull();
    await saveGbPrice("");
    await saveStorageCapacities({});
  });
});
