import ActivityPlans, { type ActivitySection } from "./ActivityPlans";
import PlanComparison from "./PlanComparison";
import { activityComparisonRows, activityPlanItems } from "../lib/activity-pricing";
import { BUSINESS_ACTIVITIES, isPlanOpenForActivity, type BusinessActivity } from "../lib/business-activity";
import { planFeatures } from "../lib/plan-features";
import type { getActivePlansForLanding } from "../lib/plans";

type Lang = "ar" | "en";

const planCta: Record<Lang, Record<string, string>> = {
  ar: { "باقة الأفراد": "ابدأ التجربة", "الباقة العادية": "جرّب الباقة العادية", "باقة المؤسسات الصغيرة": "جرّب باقة المؤسسات الصغيرة", "باقة المؤسسات الكبيرة": "جرّب باقة المؤسسات الكبيرة", "باقة الشركات": "تواصل معنا" },
  en: { "باقة الأفراد": "Start the trial", "الباقة العادية": "Try the Regular plan", "باقة المؤسسات الصغيرة": "Try the Small Enterprises plan", "باقة المؤسسات الكبيرة": "Try the Large Enterprises plan", "باقة الشركات": "Contact us" }
};

/** Builds every business's packages on the server; the browser only switches between them. */
export default function PricingByActivity({ plans, lang }: { plans: Awaited<ReturnType<typeof getActivePlansForLanding>>; lang: Lang }) {
  const sections = Object.fromEntries(BUSINESS_ACTIVITIES.map((activity) => {
    const open = plans.filter((plan) => isPlanOpenForActivity(plan.name, activity));
    const section: ActivitySection = {
      plans: open.map((plan) => {
        const features = planFeatures[plan.name];
        return {
          id: plan.id,
          name: features?.shortName[lang] ?? plan.name,
          price: String(plan.monthlyPrice),
          audience: features?.audience[lang] ?? (lang === "ar" ? "باقة مرنة تناسب احتياج فريقك." : "A flexible plan that fits your team's needs."),
          cta: planCta[lang][plan.name] ?? (lang === "ar" ? "ابدأ التجربة" : "Start the trial"),
          featured: features?.featured,
          custom: features?.custom,
          items: activityPlanItems(activity, plan, lang)
        };
      }),
      comparison: <PlanComparison plans={open} lang={lang} rows={activityComparisonRows(activity)} />
    };
    return [activity, section];
  })) as Record<BusinessActivity, ActivitySection>;
  return <ActivityPlans sections={sections} lang={lang} />;
}
