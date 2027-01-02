import { getPlans } from "../../../lib/plans";
import { getVisibleSubscriptions } from "../../../lib/admin-hidden-clients";
import AdminPageHeader from "../AdminPageHeader";
import PlansView from "./PlansView";
import ExtraPricesForm from "./ExtraPricesForm";
import { getExtraPrices } from "../../../lib/extras-price-store";
import { LinkButton } from "../ds/primitives";
import { guardPage } from "../guard";
import { getShopifyPlanPrices } from "../../../lib/shopify-billing";

// The three pre-2026 plans are kept in the database on purpose (lib/database.ts
// deactivates them rather than deleting, so an old subscriber's plan name keeps
// resolving), but once nobody is on one it is only clutter in this list. It
// reappears automatically if a subscriber is ever on it again.
const RETIRED_PLAN_NAMES = new Set(["باقة البداية", "باقة النمو", "باقة الأعمال"]);

export default async function AdminPlansPage() {
  const denied = await guardPage("billing");
  if (denied) return denied;
  const [allPlans, subscriptions, shopifyPrices] = await Promise.all([getPlans(), getVisibleSubscriptions(), getShopifyPlanPrices()]);
  const plans = allPlans.map((plan) => ({ ...plan, shopifyMonthlyUsd: shopifyPrices[plan.id] || 0 }));

  const subscriberCounts = new Map<string, number>();
  for (const subscription of subscriptions) {
    subscriberCounts.set(subscription.plan, (subscriberCounts.get(subscription.plan) || 0) + 1);
  }

  const visiblePlans = plans.filter((plan) => !(RETIRED_PLAN_NAMES.has(plan.name) && plan.active !== 1 && !subscriberCounts.get(plan.name)));

  return (
    <>
      <AdminPageHeader
        eyebrow={["الباقات", "Plans"]}
        title={["إدارة الباقات والأسعار", "Manage plans and pricing"]}
        description={["الباقات المعروضة عند إضافة عميل جديد وسعرها الشهري وحد المستخدمين.", "The plans shown when adding a new client, their monthly price, and their user limit."]}
        actions={<LinkButton href="/linkly-admin007/plans/display" variant="primary" icon="edit">الأسماء والمزايا والأنشطة</LinkButton>}
      />
      <PlansView plans={visiblePlans} subscriberCounts={Object.fromEntries(subscriberCounts)} />
      <ExtraPricesForm prices={await getExtraPrices()} />
    </>
  );
}

export const metadata = { title: "الباقات" };
