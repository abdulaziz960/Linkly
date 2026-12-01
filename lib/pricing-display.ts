// What the platform team changed about how packages are shown: their names and descriptions, the highlighted package,
// the business activities' names, order and visibility, and each package's bullets per activity. Display only:
// permissions and limits stay tied to a plan's stored name (lib/plan-access.ts), which nothing here changes.
// Pure, so the pages and the browser share it; lib/pricing-display-store.ts keeps it in the database.

import { ACTIVITY_LABELS, BUSINESS_ACTIVITIES, type BusinessActivity } from "./business-activity";
import { planDisplayName, planFeatures } from "./plan-features";

type Lang = "ar" | "en";

export type PlanText = { nameAr: string; nameEn: string; audienceAr: string; audienceEn: string };
/** An empty name keeps the built-in one. */
export type ActivityText = { ar: string; en: string; hidden: boolean };
export type ItemLists = { ar: string[]; en: string[] };

export type PricingDisplay = {
  /** By the plan's stored name. */
  plans: Record<string, PlanText>;
  /** "" keeps the built-in choice, NO_FEATURED highlights none, anything else is a plan's stored name. */
  featured: string;
  activities: Partial<Record<BusinessActivity, ActivityText>>;
  /** Empty keeps the built-in order. */
  order: BusinessActivity[];
  /** By itemsKey(activity, plan name). An empty language keeps the built-in bullets of that language. */
  items: Record<string, ItemLists>;
};

export const NO_FEATURED = "-";
export const EMPTY_DISPLAY: PricingDisplay = { plans: {}, featured: "", activities: {}, order: [], items: {} };

export const itemsKey = (activity: BusinessActivity, planName: string) => `${activity}:${planName}`;

/** The name the platform team gave this plan, or "" when it was not renamed. */
export function renamedPlan(planName: string, lang: Lang, display: PricingDisplay): string {
  const text = display.plans[planName];
  return (lang === "ar" ? text?.nameAr : text?.nameEn) || "";
}

/** The short name on pricing cards and the comparison table. */
export function shownPlanName(planName: string, lang: Lang, display: PricingDisplay): string {
  return renamedPlan(planName, lang, display) || (planFeatures[planName]?.shortName[lang] ?? planName);
}

/** The full name on a client's billing screens. */
export function billingPlanName(planName: string, lang: Lang, display: PricingDisplay): string {
  return renamedPlan(planName, lang, display) || planDisplayName(planName, lang);
}

export function shownAudience(planName: string, lang: Lang, display: PricingDisplay): string {
  const text = display.plans[planName];
  return (lang === "ar" ? text?.audienceAr : text?.audienceEn)
    || (planFeatures[planName]?.audience[lang] ?? (lang === "ar" ? "باقة مرنة تناسب احتياج فريقك." : "A flexible plan that fits your team's needs."));
}

export function isFeaturedPlan(planName: string, display: PricingDisplay): boolean {
  return display.featured ? display.featured === planName : Boolean(planFeatures[planName]?.featured);
}

/** Every activity in the order to show them; one the saved order does not know yet goes last. */
export function orderedActivities(display: PricingDisplay): BusinessActivity[] {
  const saved = display.order.filter((activity, index) => BUSINESS_ACTIVITIES.includes(activity) && display.order.indexOf(activity) === index);
  return [...saved, ...BUSINESS_ACTIVITIES.filter((activity) => !saved.includes(activity))];
}

/** The activities visitors can pick. "other" is the signup's fallback, so it is always one of them. */
export function visibleActivities(display: PricingDisplay): BusinessActivity[] {
  return orderedActivities(display).filter((activity) => activity === "other" || !display.activities[activity]?.hidden);
}

/** An activity's button label and the heading above its packages. */
export function shownActivity(activity: BusinessActivity, lang: Lang, display: PricingDisplay): { label: string; title: string } {
  const built = ACTIVITY_LABELS[activity];
  const renamed = display.activities[activity]?.[lang];
  if (!renamed) return { label: built[lang], title: lang === "ar" ? built.plansAr : built.plansEn };
  return { label: renamed, title: lang === "ar" ? `باقات ${renamed}` : `Plans for ${renamed}` };
}
