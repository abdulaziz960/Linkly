import { redirect } from "next/navigation";
import { getCurrentUser } from "../../lib/auth";
import { planFeatures } from "../../lib/plan-features";
import { getActivePlans, getPlanByName } from "../../lib/plans";
import { isPlanOpenForActivity } from "../../lib/business-activity";
import { getTenantActivity } from "../../lib/tenant-activity";
import { getPricingDisplay } from "../../lib/pricing-display-store";
import { getSubscriptionForTenant } from "../../lib/subscriptions";
import { isMoyasarLiveMode } from "../../lib/moyasar";
import { getTenantBranding } from "../../lib/tenant-branding";
import { getShopifyPlanPrices, isShopifyBilled } from "../../lib/shopify-billing";
import { isSallaBilled } from "../../lib/salla-billing";
import { getScheduledPlan } from "../../lib/scheduled-plan";
import SallaManagedNotice from "./SallaManagedNotice";
import { getWorkspaceAddon } from "../../lib/workspaces/addon-store";
import { billingTenantFor } from "../../lib/workspaces/store";
import { supportWhatsapp } from "../../lib/support-contact";
import { getExtraUsers } from "../../lib/extra-users";
import { extraProjectsMonthlyCharge } from "../../lib/workspaces/feature";

export const dynamic = "force-dynamic";
import BillingPageClient from "./BillingPageClient";
import BillingOwnerOnlyNotice from "./BillingOwnerOnlyNotice";
import AccountSuspendedNotice from "./AccountSuspendedNotice";
import "./billing.css";
import { getStorageAddon } from "../../lib/storage-addon";
import { openWorkspaceQuote } from "../../lib/quotes/store";
import { quotePayPath } from "../../lib/quotes/model";

export const metadata = { title: { absolute: "الباقات والاشتراك | Linkly" } };

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ expired?: string; shopify?: string; start?: string }> }) {
  const user = await getCurrentUser({ allowExpired: true });
  if (!user) redirect("/login?next=/billing");
  if (user.workspaceRestricted) redirect("/linkly-admin007");
  if (user.role !== "مالك الحساب") {
    // A non-owner with an expired subscription can't be sent back to
    // /dashboard - it immediately redirects them right back here, an
    // infinite loop. Show them why they're blocked instead.
    if (user.subscriptionExpired) {
      const branding = await getTenantBranding(user.tenantId);
      return <BillingOwnerOnlyNotice branding={branding} />;
    }
    redirect("/dashboard");
  }
  const [allPlans, subscription, { expired, shopify: shopifyResult, start }, branding, activity, display] = await Promise.all([getActivePlans(), getSubscriptionForTenant(user.tenantId), searchParams, getTenantBranding(user.tenantId), getTenantActivity(user.tenantId), getPricingDisplay()]);
  // Only the packages open to this kind of business, and always the one it is on.
  const plans = allPlans.filter((plan) => plan.name === subscription?.plan || isPlanOpenForActivity(plan.name, activity));
  // A workspace opened from Salla's app store is billed by Salla: nothing to buy here.
  if (await isSallaBilled(user.tenantId)) {
    return <SallaManagedNotice branding={branding} plan={subscription?.plan || ""} renewalAt={subscription?.renewalAt || ""} active={!user.subscriptionExpired} />;
  }
  // A workspace opened from a Shopify install pays through Shopify, in US dollars (lib/shopify-billing.ts).
  const shopifyPrices = await isShopifyBilled(user.tenantId) ? await getShopifyPlanPrices() : null;
  // A workspace opened by an approved quote pays that quote, on its own page.
  const openQuote = subscription?.status === "متوقف" ? await openWorkspaceQuote(user.tenantId) : null;
  if (openQuote) redirect(quotePayPath(openQuote.token));
  // An expired owner can change plan and cycle while the dashboard is locked.
  if (user.subscriptionExpired) {
    // The tenant's current plan may have been deactivated for new signups
    // since they subscribed (getActivePlans() alone would then omit it,
    // breaking the "pay to reopen with my existing plan" button below).
    const currentPlan = subscription && !plans.some((plan) => plan.name === subscription.plan)
      ? await getPlanByName(subscription.plan)
      : null;
    const availablePlans = (currentPlan ? [...plans, currentPlan] : plans).filter((plan) =>
      plan.monthlyPrice >= 1
      && (!planFeatures[plan.name]?.custom || plan.name === subscription?.plan)
      && (!shopifyPrices || shopifyPrices[plan.id] > 0)
    );
    return <AccountSuspendedNotice branding={branding} subscription={subscription} plans={availablePlans} display={display} startPayment={start === "1"} />;
  }
  // Multi-project accounts: what the extra projects add to each payment (nothing for every other account).
  const extra = await getWorkspaceAddon(await billingTenantFor(user.tenantId));
  const extraProjects = extra.extraProjects > 0 ? { count: extra.extraProjects, unitPrice: extra.unitPrice, monthly: extraProjectsMonthlyCharge(extra.extraProjects, extra.unitPrice) } : null;
  const addedUsers = await getExtraUsers(user.tenantId);
  const extraUsers = addedUsers.count > 0 ? { ...addedUsers, monthly: addedUsers.count * addedUsers.unitPrice } : null;
  const storageAddon = await getStorageAddon(await billingTenantFor(user.tenantId)).catch(() => null);
  const extraStorage = storageAddon?.gb ? { gb: storageAddon.gb, monthly: storageAddon.monthlySar } : null;
  return <BillingPageClient extraStorage={extraStorage} supportWhatsapp={supportWhatsapp()} extraPrices={shopifyPrices ? null : { user: addedUsers.unitPrice, workspace: extra.unitPrice }} extraProjects={extraProjects} extraUsers={extraUsers} plans={plans.filter((plan) => !planFeatures[plan.name]?.custom || plan.name === subscription?.plan)} subscription={subscription} expired={expired === "1"} isTestMode={!isMoyasarLiveMode()} branding={branding} shopifyPrices={shopifyPrices} shopifyResult={shopifyResult || ""} scheduledPlan={await getScheduledPlan(user.tenantId).catch(() => null)} activity={activity} display={display} />;
}
