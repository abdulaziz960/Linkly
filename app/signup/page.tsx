import SignupPageClient from "./SignupPageClient";
import { cycleFromSlug } from "../../lib/billing-pricing";
import { getActivePlans } from "../../lib/plans";
import { isTrialEligiblePlan, pickTrialPlan } from "../../lib/trial-plan";
import { BUSINESS_ACTIVITIES, signupTypeForActivity, type BusinessActivity } from "../../lib/business-activity";
import { renamedPlan, shownActivity, visibleActivities } from "../../lib/pricing-display";
import { getPricingDisplay } from "../../lib/pricing-display-store";
import "./signup.css";

export const metadata = {
  title: { absolute: "ابدأ تجربتك | Linkly" },
  robots: { index: false, follow: true }
};

export const dynamic = "force-dynamic";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ plan?: string; billing?: string; activity?: string }> }) {
  const { plan: planId, billing, activity } = await searchParams;
  const [activePlans, display] = await Promise.all([getActivePlans(), getPricingDisplay()]);
  const selectedPlan = planId ? activePlans.find((plan) => plan.id === planId) : undefined;
  // A plan the platform team renamed shows its new name; the others keep their stored one.
  const shown = (name: string) => ({ ar: renamedPlan(name, "ar", display) || name, en: renamedPlan(name, "en", display) || name });
  // Only the plans a self-serve trial can actually run on (the enterprise tier is sold through a conversation).
  const trialPlans = activePlans.filter((plan) => isTrialEligiblePlan(plan.name)).map((plan) => ({ id: plan.id, name: plan.name, shown: shown(plan.name) }));
  const defaultPlanId = pickTrialPlan(trialPlans, planId)?.id ?? "";
  const visible = visibleActivities(display);
  const activityNames = Object.fromEntries(BUSINESS_ACTIVITIES.map((key) => [key, { ar: shownActivity(key, "ar", display).label, en: shownActivity(key, "en", display).label }])) as Record<BusinessActivity, { ar: string; en: string }>;
  const hiddenActivities = BUSINESS_ACTIVITIES.filter((key) => !visible.includes(key));
  const asked = hiddenActivities.some((key) => key === activity) ? undefined : activity;
  return <SignupPageClient selectedPlan={selectedPlan ? { id: selectedPlan.id, name: selectedPlan.name, shown: shown(selectedPlan.name) } : null} selectedBilling={cycleFromSlug(billing)} plans={trialPlans} defaultPlanId={defaultPlanId} defaultBusinessType={signupTypeForActivity(asked)} activityNames={activityNames} hiddenActivities={hiddenActivities} />;
}
