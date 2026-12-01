import ActivityPlans, { type ActivitySection } from "./ActivityPlans";
import PlanComparison from "./PlanComparison";
import { activityComparisonRows, activityPlanItems } from "../lib/activity-pricing";
import { BUSINESS_ACTIVITIES, isPlanOpenForActivity, type BusinessActivity } from "../lib/business-activity";
import { planFeatures } from "../lib/plan-features";
import { isFeaturedPlan, renamedPlan, shownActivity, shownAudience, shownPlanName, visibleActivities } from "../lib/pricing-display";
import { getPricingDisplay } from "../lib/pricing-display-store";
import type { getActivePlansForLanding } from "../lib/plans";

type Lang = "ar" | "en";

const planCta: Record<Lang, Record<string, string>> = {
  ar: { "باقة الأفراد": "ابدأ التجربة", "الباقة العادية": "جرّب الباقة العادية", "باقة المؤسسات الصغيرة": "جرّب باقة المؤسسات الصغيرة", "باقة المؤسسات الكبيرة": "جرّب باقة المؤسسات الكبيرة", "باقة الشركات": "تواصل معنا" },
  en: { "باقة الأفراد": "Start the trial", "الباقة العادية": "Try the Regular plan", "باقة المؤسسات الصغيرة": "Try the Small Enterprises plan", "باقة المؤسسات الكبيرة": "Try the Large Enterprises plan", "باقة الشركات": "Contact us" }
};

/** Builds every business's packages on the server; the browser only switches between them. */
export default async function PricingByActivity({ plans, lang }: { plans: Awaited<ReturnType<typeof getActivePlansForLanding>>; lang: Lang }) {
  // What the platform team renamed, reordered, hid or rewrote from the admin panel.
  const display = await getPricingDisplay();
  const sections = Object.fromEntries(BUSINESS_ACTIVITIES.map((activity) => {
    const open = plans.filter((plan) => isPlanOpenForActivity(plan.name, activity));
    const section: ActivitySection = {
      plans: open.map((plan) => {
        const features = planFeatures[plan.name];
        return {
          id: plan.id,
          name: shownPlanName(plan.name, lang, display),
          price: String(plan.monthlyPrice),
          audience: shownAudience(plan.name, lang, display),
          // The built-in button texts name the plan, so a renamed one gets the plain text.
          cta: (!renamedPlan(plan.name, lang, display) || features?.custom ? planCta[lang][plan.name] : undefined) ?? (lang === "ar" ? "ابدأ التجربة" : "Start the trial"),
          featured: isFeaturedPlan(plan.name, display),
          custom: features?.custom,
          items: activityPlanItems(activity, plan, lang, display)
        };
      }),
      comparison: <PlanComparison plans={open} lang={lang} rows={activityComparisonRows(activity, display)} display={display} />
    };
    return [activity, section];
  })) as Record<BusinessActivity, ActivitySection>;
  const activities = visibleActivities(display).map((key) => ({ key, ...shownActivity(key, lang, display) }));
  return <ActivityPlans activities={activities} sections={sections} lang={lang} />;
}
