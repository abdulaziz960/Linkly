// What kind of business a workspace is, and what that changes in its plans: where its packages start, which sections it
// sees, and how big it may grow on each one. Pure (no database) so the dashboard, the pricing page and the server share it.
//
// A workspace with NO activity recorded (every subscriber from before activities existed, and accounts the platform
// team creates) is not touched at all: it keeps exactly what its plan gives.

import {
  INDIVIDUALS_PLAN, LARGE_ORG_PLAN, PLAN_ORDER, REAL_ESTATE_PROJECTS_VIEW, REGULAR_PLAN, SMALL_ORG_PLAN, planLimit,
  type CatalogExtra, type Grants, type PlanLimitKind, type StoreName
} from "./plan-access";
import type { ViewKey } from "../app/dashboard/types";

/** In the order the pricing page shows them. */
export const BUSINESS_ACTIVITIES = ["food", "store", "clinic", "realestate", "cars", "online", "other"] as const;
export type BusinessActivity = (typeof BUSINESS_ACTIVITIES)[number];

export const ACTIVITY_LABELS: Record<BusinessActivity, { ar: string; en: string; plansAr: string; plansEn: string }> = {
  food: { ar: "المطاعم والمحلات", en: "Restaurants and shops", plansAr: "باقات المطاعم والمحلات", plansEn: "Plans for restaurants and shops" },
  store: { ar: "المتاجر الإلكترونية", en: "Online stores", plansAr: "باقات المتاجر الإلكترونية", plansEn: "Plans for online stores" },
  clinic: { ar: "العيادات", en: "Clinics", plansAr: "باقات العيادات", plansEn: "Plans for clinics" },
  realestate: { ar: "العقار", en: "Real estate", plansAr: "باقات العقار", plansEn: "Plans for real estate" },
  cars: { ar: "معارض السيارات", en: "Car showrooms", plansAr: "باقات معارض السيارات", plansEn: "Plans for car showrooms" },
  online: { ar: "البيع بدون متجر", en: "Selling without a store", plansAr: "باقات البيع بدون متجر", plansEn: "Plans for selling without a store" },
  other: { ar: "نشاط آخر", en: "Other business", plansAr: "باقات الأنشطة الأخرى", plansEn: "Plans for other businesses" }
};

export function isBusinessActivity(value: unknown): value is BusinessActivity {
  return BUSINESS_ACTIVITIES.includes(value as BusinessActivity);
}

/** The signup form's business types (app/signup) mapped to the activity whose packages they get. */
const SIGNUP_TYPES: Record<string, BusinessActivity> = {
  restaurant: "food", retail: "food", ecommerce: "store", healthcare: "clinic", real_estate: "realestate", car_dealer: "cars", online_seller: "online",
  beauty: "other", education: "other", automotive: "other", travel: "other", professional_services: "other", other: "other"
};

export function activityOfBusinessType(businessType: string | null | undefined): BusinessActivity | null {
  return businessType && Object.hasOwn(SIGNUP_TYPES, businessType) ? SIGNUP_TYPES[businessType] : null;
}

/** The signup business type to preselect for a visitor coming from an activity's packages (none where several fit). */
export function signupTypeForActivity(activity: string | null | undefined): string {
  const only: Partial<Record<BusinessActivity, string>> = { store: "ecommerce", clinic: "healthcare", realestate: "real_estate", cars: "car_dealer", online: "online_seller" };
  return isBusinessActivity(activity) ? only[activity] ?? "" : "";
}

/** The business type recorded for an account the platform team creates for a business of this activity. */
export function businessTypeForActivity(activity: BusinessActivity): string {
  const types: Record<BusinessActivity, string> = { food: "restaurant", store: "ecommerce", clinic: "healthcare", realestate: "real_estate", cars: "car_dealer", online: "online_seller", other: "other" };
  return types[activity];
}

/** The cheapest package a new subscriber of this activity may take. */
export const ACTIVITY_START_PLAN: Record<BusinessActivity, string> = {
  store: INDIVIDUALS_PLAN, other: INDIVIDUALS_PLAN, food: REGULAR_PLAN, online: REGULAR_PLAN, clinic: REGULAR_PLAN, realestate: REGULAR_PLAN, cars: REGULAR_PLAN
};

/** The cheapest package that connects a plain API number: the one after the business's first. */
export function whatsappApiNumberPlan(activity: BusinessActivity | null | undefined): string {
  return PLAN_ORDER[PLAN_ORDER.indexOf(activity ? ACTIVITY_START_PLAN[activity] : INDIVIDUALS_PLAN) + 1]!;
}

/** Whether a package is offered to this activity. A plan outside the standard tiers (custom, admin-made) is always offered. */
export function isPlanOpenForActivity(planName: string, activity: BusinessActivity | null | undefined): boolean {
  if (!activity) return true;
  const index = PLAN_ORDER.indexOf(planName);
  return index === -1 || index >= PLAN_ORDER.indexOf(ACTIVITY_START_PLAN[activity]);
}

export function activityStartMessage(activity: BusinessActivity): string {
  return `باقات ${ACTIVITY_LABELS[activity].ar} تبدأ من «${ACTIVITY_START_PLAN[activity]}». اختر هذه الباقة أو أعلى منها.`;
}

/** Sections a business of this kind has no use for (the Developers page is not one: every business may connect a system). The platform team can still unlock any of them for one client. */
const HIDDEN_VIEWS: Record<BusinessActivity, ViewKey[]> = {
  food: [],
  online: ["branches"],
  store: ["catalog", "branches"],
  // A clinic keeps its branches with its doctors, apart from the catalog's branches.
  clinic: ["catalog", "branches"],
  realestate: ["catalog"],
  // A showroom keeps its cars and stock in its own system; Linkly holds its customers and their requests.
  cars: ["catalog"],
  other: ["catalog"]
};

type SizeCaps = Partial<Record<PlanLimitKind, number | null>>;

/** How big each activity may grow on each package. A kind that is not listed keeps the plan's own cap. */
const SIZE_CAPS: Partial<Record<BusinessActivity, Record<string, SizeCaps>>> = {
  food: { [REGULAR_PLAN]: { products: 100 }, [SMALL_ORG_PLAN]: { products: 200 }, [LARGE_ORG_PLAN]: { products: 300 } },
  online: { [REGULAR_PLAN]: { products: 100 }, [SMALL_ORG_PLAN]: { products: 200 }, [LARGE_ORG_PLAN]: { products: 300 } },
  clinic: { [REGULAR_PLAN]: { doctors: 3, clinicBranches: 1 }, [SMALL_ORG_PLAN]: { doctors: 10, clinicBranches: 3 }, [LARGE_ORG_PLAN]: { doctors: null, clinicBranches: 50 } },
  realestate: { [REGULAR_PLAN]: { projects: 2 }, [SMALL_ORG_PLAN]: { projects: 10 }, [LARGE_ORG_PLAN]: { projects: null } },
  // The cars on a showroom's order form. The individuals row is for a client the team puts on it by hand.
  cars: { [INDIVIDUALS_PLAN]: { cars: 10 }, [REGULAR_PLAN]: { cars: 10 }, [SMALL_ORG_PLAN]: { cars: 25 }, [LARGE_ORG_PLAN]: { cars: 50 } }
};

/**
 * A workspace's grants once its activity is taken into account. Whatever the platform team granted by hand wins over
 * what the activity would hide or cap.
 */
export function applyActivity(manual: Grants, activity: BusinessActivity | null | undefined, planName: string | null | undefined): Grants {
  if (!activity) return manual;
  const sellsFromCatalog = (activity === "food" || activity === "online") && Boolean(planName) && Object.hasOwn(SIZE_CAPS[activity]!, planName!);
  const views = new Set<ViewKey>(manual.views);
  if (sellsFromCatalog) views.add("catalog");
  if (activity === "clinic" || activity === "realestate" || activity === "cars") views.add(REAL_ESTATE_PROJECTS_VIEW);
  const blocked: CatalogExtra[] = sellsFromCatalog && planName === REGULAR_PLAN && !manual.views.includes("catalog") ? ["loyalty", "dailyClosing"] : [];
  // The leads page's statistics come from the small-enterprises package.
  if (planName === INDIVIDUALS_PLAN || planName === REGULAR_PLAN) blocked.push("leadStats");
  // A business's first package connects WhatsApp through the Business app only.
  const tier = planName ? PLAN_ORDER.indexOf(planName) : -1;
  if (tier !== -1 && tier <= PLAN_ORDER.indexOf(ACTIVITY_START_PLAN[activity])) blocked.push("whatsappApiNumber");
  const stores: StoreName[] = activity === "store" ? ["zid"] : [];
  return {
    ...manual,
    views: Array.from(views),
    limits: { ...(planName ? SIZE_CAPS[activity]?.[planName] : undefined), ...manual.limits },
    activity,
    hidden: Array.from(new Set([...HIDDEN_VIEWS[activity].filter((view) => !views.has(view)), ...(manual.hidden ?? [])])),
    stores,
    blocked
  };
}

/** The cheapest package of this activity that allows more than `current` of a capped thing. */
export function activityUpgradeTarget(activity: BusinessActivity, kind: PlanLimitKind, current: number): string | null {
  const none: Grants = { views: [], features: [], channels: [], limits: {}, numbers: {} };
  return PLAN_ORDER.find((name) => {
    if (!isPlanOpenForActivity(name, activity)) return false;
    const cap = planLimit(name, kind, applyActivity(none, activity, name));
    return cap === null || cap > current;
  }) ?? null;
}
