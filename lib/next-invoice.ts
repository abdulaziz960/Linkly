import { cyclePriceFor, isBillingCycle, type BillingCycle } from "./billing-pricing";
import { extraUsersCharge, subscriptionPrice } from "./extra-users";
import { prisma } from "./prisma";
import { getScheduledPlan } from "./scheduled-plan";

export type NextInvoice = {
  billingCycle: BillingCycle;
  /** All before tax, in riyals: the plan alone, the extra users' share, and the whole payment. */
  planPrice: number;
  extraUsers: number;
  total: number;
};

/** The client's next subscription payment as renewal will work it out: on the plan scheduled for it, when there is one. */
export async function nextInvoice(subscription: { tenantId: string; plan: string; billingCycle: string } & NonNullable<Parameters<typeof cyclePriceFor>[0]>): Promise<NextInvoice | null> {
  const { tenantId } = subscription;
  const scheduled = await getScheduledPlan(tenantId).catch(() => null);
  const plan = await prisma.plan.findUnique({ where: { name: scheduled?.planName ?? subscription.plan } });
  if (!plan) return null;
  const billingCycle = scheduled?.billingCycle ?? (isBillingCycle(subscription.billingCycle) ? subscription.billingCycle : "شهري");
  return {
    billingCycle,
    planPrice: cyclePriceFor(subscription, plan, billingCycle),
    extraUsers: await extraUsersCharge(tenantId, billingCycle),
    total: await subscriptionPrice(tenantId, subscription, plan, billingCycle)
  };
}
