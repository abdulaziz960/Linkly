// Per-plan feature access (isomorphic - no Prisma import, so client
// components can use it). Channel restrictions live on the Plan row
// (allowedChannels); this file holds everything else a plan can restrict:
// which dashboard sections are open, how rich the auto-reply may be, and
// whether reports are the basic version.
//
// Only plans listed in RESTRICTED_PLANS are limited. Every other plan (and a
// tenant with no/unknown plan) stays fully open, so tightening one tier never
// affects the others - add an entry here to restrict another tier later.

import { allViewKeys } from "./permissions";
import { CHANNEL_CATALOG, channelLabel, isValidChannelKey, parseAllowedChannels, type AllowedChannels, type ChannelKey } from "./channel-catalog";
import type { ViewKey } from "../app/dashboard/types";
import type { BusinessActivity } from "./business-activity";

/** The last four are only ever capped by a business activity (lib/business-activity.ts); no plan caps them itself. */
export type PlanLimitKind = "teams" | "products" | "branches" | "kbEntries" | "doctors" | "clinicBranches" | "projects" | "cars";

/** Parts of a section a package can include or not, apart from the section itself (the catalog's extras, the leads page's ad links and statistics). */
export type CatalogExtra = "loyalty" | "dailyClosing" | "leadStats" | "whatsappApiNumber";
const ANY_SIZE = { doctors: null, clinicBranches: null, projects: null, cars: null } as const;

/** Ad platforms Linkly can send conversion events to. */
export type AdEventPlatform = "meta" | "snapchat" | "tiktok";
export const AD_EVENT_PLATFORM_LABELS: Record<AdEventPlatform, string> = { meta: "ميتا", snapchat: "سناب شات", tiktok: "تيك توك" };

export type PlanRestriction = {
  /** Dashboard sections this plan may open - everything else is locked. */
  views: ViewKey[];
  /** Auto-reply step types this plan may use ("*" = all). */
  botNodeTypes: string[] | "*";
  /** Maximum number of auto-reply steps (null = no cap). */
  botMaxSteps: number | null;
  /** Reports show the basic summary only (no employee/team/AI/conversion analytics). */
  basicReports: boolean;
  /** Unanswered-conversation escalation (SLA alerts to the owner/team lead). */
  escalation: boolean;
  /** Caps on how many of a thing the workspace may have (null = unlimited). */
  limits: Record<PlanLimitKind, number | null>;
  /** Campaigns that repeat on a schedule. */
  recurringCampaigns: boolean;
  /** Segments built from a past campaign's engagement (basic segments use tags only). */
  advancedSegments: boolean;
  /** Excel export in reports. */
  reportsExcel: boolean;
  /** Ad platforms this plan may send conversion events to (campaign optimisation). */
  adEvents: AdEventPlatform[];
  /** Linking an online store: Zid and Shopify (Salla is open to every plan). */
  storeIntegrations: boolean;
  /** The ad-platform cards of the integrations page (Lead Gen receiving and conversion events). */
  adIntegrations: boolean;
};

export const INDIVIDUALS_PLAN = "باقة الأفراد";
export const REGULAR_PLAN = "الباقة العادية";
export const SMALL_ORG_PLAN = "باقة المؤسسات الصغيرة";
export const LARGE_ORG_PLAN = "باقة المؤسسات الكبيرة";
export const ENTERPRISE_PLAN = "باقة الشركات";

/** Cheapest first - an upgrade prompt points to the first plan that has what's locked. */
export const PLAN_ORDER = [INDIVIDUALS_PLAN, REGULAR_PLAN, SMALL_ORG_PLAN, LARGE_ORG_PLAN, ENTERPRISE_PLAN];

// "integrations" (Salla only for plans below Large - see adIntegrations) and "templates" (the order messages Salla sends need them) are in every plan.
const INDIVIDUALS_VIEWS: ViewKey[] = ["inbox", "contacts", "tags", "quickReplies", "bot", "reports", "settings", "employees", "integrations", "templates", "adLinks"];
// The regular plan opens the AI assistant too, but only with the customer's OWN API key: the Linkly-managed
// AI (our key, our cost) stays a small-enterprises feature - it needs a positive aiDailyLimit on the Plan row, which this plan doesn't have.
export const REAL_ESTATE_PROJECTS_VIEW: ViewKey = "pipeline";
const REGULAR_VIEWS: ViewKey[] = [...INDIVIDUALS_VIEWS, "teams", "workHours", "campaigns", "emailPromotions", "segments", "ai", "branches"];
const SMALL_ORG_VIEWS: ViewKey[] = [...REGULAR_VIEWS, "automations", "knowledgeBase", "operations", "analytics"];
const LARGE_ORG_VIEWS: ViewKey[] = [...SMALL_ORG_VIEWS, "developers", "catalog"];

// What the AI-free bot may use. AI and Knowledge Base steps arrive with the AI assistant (small enterprises); the catalog step with the catalog (large).
const BOT_STEPS_BASIC = ["إرسال رسالة", "إرسال صورة", "إرسال فيديو", "إرسال مستند", "إرسال قائمة قصيرة", "إرسال قائمة طويلة", "أقرب فرع", "حجز موعد", "تحويل لفريق", "تحويل لموظف", "إغلاق المحادثة"];

// Only the plans listed here are limited, each to exactly its own features.
// Enterprise (and any unknown/custom plan) is fully open. Channels are
// restricted separately by the Plan row's allowedChannels.
export const RESTRICTED_PLANS: Record<string, PlanRestriction> = {
  [INDIVIDUALS_PLAN]: {
    // WhatsApp inbox, customers, tags, quick replies, a simple bot, basic
    // reports - plus settings (to connect WhatsApp) and the employees page
    // (to see the single-user limit and upgrade).
    views: INDIVIDUALS_VIEWS,
    botNodeTypes: ["إرسال رسالة", "إرسال قائمة قصيرة", "حجز موعد", "تحويل لموظف", "إغلاق المحادثة"],
    botMaxSteps: 6,
    basicReports: true,
    // A single-user plan has nobody to escalate to.
    escalation: false,
    limits: { teams: 0, products: 0, branches: 0, kbEntries: 0, ...ANY_SIZE },
    recurringCampaigns: false,
    advancedSegments: false,
    reportsExcel: false,
    adEvents: [],
    storeIntegrations: false,
    adIntegrations: false
  },
  [REGULAR_PLAN]: {
    views: REGULAR_VIEWS,
    botNodeTypes: [...BOT_STEPS_BASIC, "رد AI تلقائي"],
    botMaxSteps: 15,
    basicReports: true,
    // Fixed 30-minute escalation: the settings live in Automations, which this plan doesn't have.
    escalation: true,
    limits: { teams: 2, products: 0, branches: 30, kbEntries: 0, ...ANY_SIZE },
    recurringCampaigns: false,
    advancedSegments: false,
    reportsExcel: false,
    adEvents: ["meta"],
    storeIntegrations: false,
    adIntegrations: false
  },
  [SMALL_ORG_PLAN]: {
    views: SMALL_ORG_VIEWS,
    botNodeTypes: "*",
    botMaxSteps: null,
    basicReports: false,
    escalation: true,
    limits: { teams: null, products: 0, branches: 65, kbEntries: 50, ...ANY_SIZE },
    recurringCampaigns: true,
    advancedSegments: true,
    reportsExcel: false,
    adEvents: ["meta"],
    storeIntegrations: false,
    adIntegrations: false
  },
  [LARGE_ORG_PLAN]: {
    views: LARGE_ORG_VIEWS,
    botNodeTypes: "*",
    botMaxSteps: null,
    basicReports: false,
    escalation: true,
    limits: { teams: null, products: 300, branches: 100, kbEntries: 200, ...ANY_SIZE },
    recurringCampaigns: true,
    advancedSegments: true,
    reportsExcel: true,
    adEvents: ["meta", "snapchat", "tiktok"],
    storeIntegrations: true,
    adIntegrations: true
  }
};

// Which channels each plan may connect - the single source for the Plan rows' allowedChannels
// (seed in lib/database.ts, migration in lib/plan-prices.ts), the upgrade prompts and the
// landing comparison. Each tier includes everything below it. Cheap, popular channels come
// first; the ones that cost more to keep in sync (polling, third-party APIs) sit higher up,
// and X (paid API) is enterprise-only via "*".
export const PLAN_CHANNELS: Record<string, ChannelKey[] | "*"> = {
  [INDIVIDUALS_PLAN]: ["whatsapp"],
  [REGULAR_PLAN]: ["whatsapp", "instagram", "telegram", "email", "meta_leads"],
  [SMALL_ORG_PLAN]: ["whatsapp", "instagram", "telegram", "email", "facebook", "google_maps", "meta_leads"],
  [LARGE_ORG_PLAN]: ["whatsapp", "instagram", "telegram", "email", "facebook", "google_maps", "meta_leads", "tiktok", "youtube", "linkedin", "snapchat", "sms"],
  [ENTERPRISE_PLAN]: "*"
};

/** The Plan row's allowedChannels string for a plan ("*" or comma-separated keys). */
export function planChannelsString(planName: string): string {
  const channels = PLAN_CHANNELS[planName];
  return channels === "*" || !channels ? "*" : channels.join(",");
}

export function isChannelInPlan(planName: string, channel: ChannelKey): boolean {
  const channels = PLAN_CHANNELS[planName];
  return channels === "*" || Boolean(channels?.includes(channel));
}

/** The cheapest plan that includes a section. */
export function upgradeTargetForView(view: ViewKey): string {
  const plan = PLAN_ORDER.find((name) => (RESTRICTED_PLANS[name] ? RESTRICTED_PLANS[name].views.includes(view) : true));
  return plan ?? ENTERPRISE_PLAN;
}

export function upgradeTargetForChannel(channel: ChannelKey): string {
  return PLAN_ORDER.find((name) => isChannelInPlan(name, channel)) ?? ENTERPRISE_PLAN;
}

/** The cheapest plan whose bot may use a step type. */
export function upgradeTargetForBotStep(stepType: string): string {
  const plan = PLAN_ORDER.find((name) => {
    const restriction = RESTRICTED_PLANS[name];
    return !restriction || restriction.botNodeTypes === "*" || restriction.botNodeTypes.includes(stepType);
  });
  return plan ?? ENTERPRISE_PLAN;
}

export function getPlanRestriction(planName: string | null | undefined): PlanRestriction | null {
  return planName ? RESTRICTED_PLANS[planName] ?? null : null;
}

export function lockedViewsForPlan(planName: string | null | undefined): ViewKey[] {
  const restriction = getPlanRestriction(planName);
  if (!restriction) return [];
  return allViewKeys.filter((view) => !restriction.views.includes(view));
}

export function isEscalationAllowedForPlan(planName: string | null | undefined, grants: Grants = NO_GRANTS): boolean {
  return grants.features.includes("escalation") || (getPlanRestriction(planName)?.escalation ?? true);
}

// When the platform team unlocks a page for one workspace, the caps and the bot steps tied to that page open too -
// otherwise e.g. an unlocked catalog would still allow 0 products.
export const GRANT_LIMIT_KIND: Partial<Record<ViewKey, PlanLimitKind>> = { catalog: "products", branches: "branches", knowledgeBase: "kbEntries", teams: "teams" };
export const GRANT_BOT_STEPS: Partial<Record<ViewKey, string[]>> = {
  ai: ["رد AI تلقائي"],
  knowledgeBase: ["رد من قاعدة المعرفة"],
  catalog: ["عرض الكتالوج", "تتبع الطلب"],
  branches: ["أقرب فرع"],
  teams: ["تحويل لفريق"]
};

// ---- Per-workspace grants (set by the platform team in the admin panel) ----
// A grant lifts one thing for ONE workspace without changing its plan: a page, a feature
// switch, a channel, or an "unlimited" for a capped thing. Stored as strings: a page key as-is,
// the rest prefixed ("feature:", "channel:", "limit:").

export const GRANT_FEATURES = ["recurringCampaigns", "advancedSegments", "fullReports", "reportsExcel", "escalation", "unlimitedBot", "adEvents", "storeIntegrations", "whatsappApiNumber"] as const;
export type GrantFeature = typeof GRANT_FEATURES[number];

export const GRANT_FEATURE_LABELS: Record<GrantFeature, { ar: string; en: string }> = {
  recurringCampaigns: { ar: "حملات متكررة بجدولة", en: "Recurring campaigns" },
  advancedSegments: { ar: "تقسيم العملاء بتفاعل الحملات", en: "Campaign-engagement segments" },
  fullReports: { ar: "التقارير الكاملة (موظفون وفرق وSLA)", en: "Full reports" },
  reportsExcel: { ar: "تصدير التقارير إلى Excel", en: "Excel report export" },
  escalation: { ar: "تصعيد المحادثات المتأخرة", en: "Escalation of late conversations" },
  unlimitedBot: { ar: "رد آلي بلا حد خطوات وبكل أنواع الخطوات", en: "Unlimited bot steps and all step types" },
  adEvents: { ar: "إرسال الأحداث لمنصات الإعلانات (ميتا وسناب وتيك توك)", en: "Ad-platform conversion events (Meta, Snapchat, TikTok)" },
  storeIntegrations: { ar: "ربط المتاجر (سلة وزد وشوبيفاي)", en: "Store integrations (Salla and Zid, plus Shopify)" },
  whatsappApiNumber: { ar: "ربط واتساب برقم جديد على API", en: "Connect WhatsApp with a new API number" }
};

export const LIMIT_KIND_LABELS: Record<PlanLimitKind, string> = { teams: "عدد الفرق", products: "عدد المنتجات", branches: "عدد الفروع", kbEntries: "مدخلات قاعدة المعرفة", doctors: "عدد الأطباء", clinicBranches: "عدد فروع العيادة", projects: "عدد المشاريع العقارية", cars: "عدد سيارات نموذج الطلب" };

export const GRANT_NUMBERS = ["botMaxSteps", "aiDaily", "aiMonthly", "escalationMinutes"] as const;
export type GrantNumber = typeof GRANT_NUMBERS[number];

export const GRANT_NUMBER_LABELS: Record<GrantNumber, { ar: string; hint: string; min: number; max: number }> = {
  botMaxSteps: { ar: "أقصى عدد خطوات الرد الآلي", hint: "خطوة", min: 1, max: 500 },
  aiDaily: { ar: "حد مساعد AI اليومي (مفتاح لنكلي)", hint: "طلب/يوم", min: 0, max: 100000 },
  aiMonthly: { ar: "حد مساعد AI الشهري (مفتاح لنكلي)", hint: "طلب/شهر", min: 0, max: 1000000 },
  escalationMinutes: { ar: "مدة التصعيد", hint: "دقيقة", min: 1, max: 1440 }
};

/** A custom cap for one counted thing: a number, or null for "unlimited". */
export type LimitGrants = Partial<Record<PlanLimitKind, number | null>>;

export type Grants = {
  views: ViewKey[];
  features: GrantFeature[];
  channels: ChannelKey[];
  /** Custom caps (a number, or null = unlimited) that replace the plan's. */
  limits: LimitGrants;
  /** Custom numbers that replace the plan's (bot steps, AI limits, escalation minutes). */
  numbers: Partial<Record<GrantNumber, number>>;
  // The rest comes from the workspace's business activity (lib/business-activity.ts) and is never stored.
  activity?: BusinessActivity;
  /** Sections this workspace does not see: what the platform team hid by hand (stored as "hide:<page>"), plus those its kind of business has no use for. */
  hidden?: ViewKey[];
  /** Stores it may link whatever its plan says. */
  stores?: StoreName[];
  /** Catalog parts its package does not include. */
  blocked?: CatalogExtra[];
};
/** Pages that can never be hidden: the settings page is how a workspace connects its channels and reaches its own account. */
export const UNHIDEABLE_VIEWS: ViewKey[] = ["settings"];

export const NO_GRANTS: Grants = { views: [], features: [], channels: [], limits: {}, numbers: {} };

export function parseGrantKeys(keys: string[]): Grants {
  const grants: Grants = { views: [], features: [], channels: [], limits: {}, numbers: {} };
  for (const key of keys) {
    if (key.startsWith("feature:")) {
      const name = key.slice(8);
      if ((GRANT_FEATURES as readonly string[]).includes(name)) grants.features.push(name as GrantFeature);
    } else if (key.startsWith("channel:")) {
      const name = key.slice(8);
      if (isValidChannelKey(name)) grants.channels.push(name);
    } else if (key.startsWith("limit:")) {
      const [name, raw] = key.slice(6).split("=");
      if (name in LIMIT_KIND_LABELS) {
        const value = raw === "unlimited" || raw === undefined ? null : Number(raw);
        if (value === null || (Number.isInteger(value) && value >= 0 && value <= 1_000_000)) grants.limits[name as PlanLimitKind] = value;
      }
    } else if (key.startsWith("num:")) {
      const [name, raw] = key.slice(4).split("=");
      const spec = (GRANT_NUMBERS as readonly string[]).includes(name) ? GRANT_NUMBER_LABELS[name as GrantNumber] : null;
      const value = Number(raw);
      if (spec && raw !== undefined && Number.isInteger(value) && value >= spec.min && value <= spec.max) grants.numbers[name as GrantNumber] = value;
    } else if (key.startsWith("hide:")) {
      const name = key.slice(5);
      if ((allViewKeys as string[]).includes(name) && !UNHIDEABLE_VIEWS.includes(name as ViewKey)) grants.hidden = [...(grants.hidden ?? []), name as ViewKey];
    } else if ((allViewKeys as string[]).includes(key)) {
      grants.views.push(key as ViewKey);
    }
  }
  return grants;
}

export function encodeGrantKeys(grants: Grants): string[] {
  return [
    ...grants.views,
    ...(grants.hidden ?? []).map((view) => `hide:${view}`),
    ...grants.features.map((f) => `feature:${f}`),
    ...grants.channels.map((c) => `channel:${c}`),
    ...(Object.entries(grants.limits) as Array<[PlanLimitKind, number | null]>).map(([kind, value]) => `limit:${kind}=${value === null ? "unlimited" : value}`),
    ...(Object.entries(grants.numbers) as Array<[GrantNumber, number]>).map(([name, value]) => `num:${name}=${value}`)
  ];
}

/** What an admin may unlock for a workspace on this plan: only what the plan doesn't already include. */
export type Grantable = { views: ViewKey[]; hideable: ViewKey[]; features: GrantFeature[]; channels: ChannelKey[]; limits: PlanLimitKind[]; numbers: GrantNumber[] };

export function grantableForPlan(planName: string | null | undefined, allowedChannelsRaw: string | null | undefined): Grantable {
  const restriction = getPlanRestriction(planName);
  const channels = allowedChannelsRaw ? parseAllowedChannels(allowedChannelsRaw) : ("*" as const);
  const features: GrantFeature[] = !restriction ? [] : GRANT_FEATURES.filter((feature) => {
    if (feature === "recurringCampaigns") return !restriction.recurringCampaigns;
    if (feature === "advancedSegments") return !restriction.advancedSegments;
    if (feature === "fullReports") return restriction.basicReports;
    if (feature === "reportsExcel") return !restriction.reportsExcel;
    if (feature === "escalation") return !restriction.escalation;
    if (feature === "adEvents") return restriction.adEvents.length < 3;
    if (feature === "storeIntegrations") return !restriction.storeIntegrations;
    // Only a first package can be without it (lib/business-activity.ts: Individuals, or Regular for some businesses).
    if (feature === "whatsappApiNumber") return planName === INDIVIDUALS_PLAN || planName === REGULAR_PLAN;
    return restriction.botNodeTypes !== "*" || restriction.botMaxSteps !== null;
  });
  return {
    views: Array.from(new Set([...lockedViewsForPlan(planName), REAL_ESTATE_PROJECTS_VIEW])),
    // Any page the plan opens may be hidden for one client; the ones it locks are already out of sight.
    hideable: allViewKeys.filter((view) => !UNHIDEABLE_VIEWS.includes(view) && !lockedViewsForPlan(planName).includes(view)),
    features,
    channels: channels === "*" ? [] : CHANNEL_CATALOG.map((entry) => entry.key).filter((key) => !channels.includes(key)),
    // Any counted thing can get a custom cap, and any number can be overridden, on any plan.
    limits: Object.keys(LIMIT_KIND_LABELS) as PlanLimitKind[],
    numbers: [...GRANT_NUMBERS]
  };
}

/** The pages an admin may unlock for a workspace on this plan: the ones its plan locks. */
export function grantablePagesForPlan(planName: string | null | undefined): ViewKey[] {
  return lockedViewsForPlan(planName);
}

/** A plan's cap on a thing (teams, products, ...). null = unlimited. */
export function planLimit(planName: string | null | undefined, kind: PlanLimitKind, grants: Grants = NO_GRANTS): number | null {
  // A custom cap (number, or null = unlimited) wins; an unlocked page also lifts its own cap.
  if (kind in grants.limits) return grants.limits[kind] ?? null;
  if (grants.views.some((view) => GRANT_LIMIT_KIND[view] === kind)) return null;
  return getPlanRestriction(planName)?.limits[kind] ?? null;
}

const LIMIT_LABELS: Record<PlanLimitKind, string> = { teams: "الفرق", products: "المنتجات", branches: "الفروع", kbEntries: "مدخلات قاعدة المعرفة", doctors: "الأطباء", clinicBranches: "فروع العيادة", projects: "المشاريع", cars: "السيارات" };

/** The cheapest plan that allows more than `limit` of this thing. */
export function upgradeTargetForLimit(kind: PlanLimitKind, current: number): string {
  const plan = PLAN_ORDER.find((name) => {
    const restriction = RESTRICTED_PLANS[name];
    if (!restriction) return true;
    const cap = restriction.limits[kind];
    return cap === null || cap > current;
  });
  return plan ?? ENTERPRISE_PLAN;
}

export function limitReachedMessage(kind: PlanLimitKind, limit: number, target?: string): string {
  if (limit === 0) return `${LIMIT_LABELS[kind]} غير متاحة في باقتك الحالية. رقِّ باقتك للاستمتاع بالمزايا.`;
  return `وصلت للحد الأقصى من ${LIMIT_LABELS[kind]} في باقتك الحالية (${limit}). رقِّ باقتك (من ${target ?? upgradeTargetForLimit(kind, limit)}) لإضافة المزيد.`;
}

export function isRecurringCampaignAllowed(planName: string | null | undefined, grants: Grants = NO_GRANTS): boolean {
  return grants.features.includes("recurringCampaigns") || (getPlanRestriction(planName)?.recurringCampaigns ?? true);
}

export function isAdvancedSegmentAllowed(planName: string | null | undefined, grants: Grants = NO_GRANTS): boolean {
  return grants.features.includes("advancedSegments") || (getPlanRestriction(planName)?.advancedSegments ?? true);
}

/** Whether the plan (or a grant) lets the workspace send conversion events to this ad platform. */
export function isAdEventsAllowed(planName: string | null | undefined, platform: AdEventPlatform, grants: Grants = NO_GRANTS): boolean {
  const restriction = getPlanRestriction(planName);
  return !restriction || grants.features.includes("adEvents") || restriction.adEvents.includes(platform);
}

export type StoreName = "salla" | "zid" | "shopify";

/**
 * Connecting WhatsApp with a plain API number (the second way; connecting a number that stays in the WhatsApp Business
 * app is in every package). Not in a business's first package; a workspace with no recorded business starts at Individuals.
 */
export function isWhatsAppApiNumberAllowed(planName: string | null | undefined, grants: Grants = NO_GRANTS): boolean {
  if (grants.features.includes("whatsappApiNumber")) return true;
  if (grants.activity) return !grants.blocked?.includes("whatsappApiNumber");
  return planName !== INDIVIDUALS_PLAN;
}

/** Salla can be linked on every plan; Zid and Shopify only where the plan includes store integrations. */
export function isStoreIntegrationAllowed(planName: string | null | undefined, grants: Grants = NO_GRANTS, store: StoreName = "zid"): boolean {
  if (store === "salla") return true;
  const restriction = getPlanRestriction(planName);
  return !restriction || grants.features.includes("storeIntegrations") || restriction.storeIntegrations || Boolean(grants.stores?.includes(store));
}

/** The ad-platform part of the integrations page (Lead Gen receiving, conversion events). */
export function isAdIntegrationsAllowed(planName: string | null | undefined, grants: Grants = NO_GRANTS): boolean {
  const restriction = getPlanRestriction(planName);
  return !restriction || grants.features.includes("adEvents") || restriction.adIntegrations;
}

export function upgradeMessageForAdEvents(platform: AdEventPlatform): string {
  const target = PLAN_ORDER.find((name) => (RESTRICTED_PLANS[name] ? RESTRICTED_PLANS[name].adEvents.includes(platform) : true)) ?? ENTERPRISE_PLAN;
  return `إرسال أحداث إعلانات ${AD_EVENT_PLATFORM_LABELS[platform]} غير متاح في باقتك الحالية، وهو متاح بدءًا من ${target}. رقِّ باقتك للاستمتاع بالمزايا.`;
}

export function upgradeMessageForStoreIntegration(): string {
  const target = PLAN_ORDER.find((name) => (RESTRICTED_PLANS[name] ? RESTRICTED_PLANS[name].storeIntegrations : true)) ?? ENTERPRISE_PLAN;
  return `ربط متجر زد وشوبيفاي غير متاح في باقتك الحالية، وهو متاح بدءًا من ${target}. (ربط سلة متاح في كل الباقات.) رقِّ باقتك للاستمتاع بالمزايا.`;
}

export function isViewLockedForPlan(planName: string | null | undefined, view: ViewKey): boolean {
  const restriction = getPlanRestriction(planName);
  return restriction ? !restriction.views.includes(view) : false;
}

export function upgradeMessageForView(view: ViewKey, label: string): string {
  return `ميزة «${label}» غير متاحة في باقتك الحالية، وهي متاحة بدءًا من ${upgradeTargetForView(view)}. رقِّ باقتك للاستمتاع بالمزايا.`;
}

export function upgradeMessageForChannel(channel: ChannelKey): string {
  return `باقتك لا تدعم الربط مع منصة ${channelLabel(channel)}، وهي متاحة بدءًا من ${upgradeTargetForChannel(channel)}. رقِّ باقتك للاستمتاع بالمزايا.`;
}

/** Serializable snapshot the dashboard reads (server computes it once per page load). */
export type PlanAccessData = {
  planName: string;
  lockedViews: ViewKey[];
  /** Sections hidden entirely unless the platform team explicitly enables them for this workspace. */
  hiddenViews: ViewKey[];
  allowedChannels: AllowedChannels;
  botNodeTypes: string[] | "*";
  botMaxSteps: number | null;
  basicReports: boolean;
  reportsExcel: boolean;
  /** Still on the free trial - the upgrade popup then offers to try the plan instead of paying. */
  isTrial: boolean;
  /** The integrations page shows the ad platforms too. */
  adIntegrations: boolean;
  /** Which of them it shows. */
  adPlatforms: AdEventPlatform[];
  /** The store cards of the integrations page (none for a business that has no online store). */
  stores: StoreName[];
  /** Catalog parts this package does not include. */
  blockedExtras: CatalogExtra[];
  /** May connect WhatsApp with a plain API number (a Business app number is open to every package). */
  whatsappApiNumber: boolean;
  recurringCampaigns: boolean;
  advancedSegments: boolean;
  activity?: BusinessActivity;
  /** "Coming soon" channels this signed-in account may already connect (lib/channel-preview.ts). */
  previewChannels?: string[];
};

export function buildPlanAccess(planName: string | null | undefined, allowedChannelsRaw: string | null | undefined, isTrial = false, grants: Grants = NO_GRANTS): PlanAccessData {
  const restriction = getPlanRestriction(planName);
  const extraSteps = grants.views.flatMap((view) => GRANT_BOT_STEPS[view] ?? []);
  const baseChannels = allowedChannelsRaw ? parseAllowedChannels(allowedChannelsRaw) : "*";
  const allowedChannels = baseChannels === "*" ? "*" : Array.from(new Set([...baseChannels, ...grants.channels]));
  const unlimitedBot = grants.features.includes("unlimitedBot");
  // The integrations page shows each ad platform the package includes: Meta from the regular package, all of them
  // from the large-enterprises one.
  const allPlatforms: AdEventPlatform[] = ["meta", "snapchat", "tiktok"];
  const adPlatforms: AdEventPlatform[] = isAdIntegrationsAllowed(planName, grants) ? allPlatforms
    : allPlatforms.filter((platform) => isAdEventsAllowed(planName, platform, grants));
  const adIntegrations = adPlatforms.length > 0;
  // The first package has no integrations page, except for an online store (or one the platform team opened store linking or the ad integrations for).
  const firstPackageWithoutStore = planName === INDIVIDUALS_PLAN && grants.activity !== "store" && !grants.features.includes("storeIntegrations") && !adIntegrations;
  const stores: StoreName[] = firstPackageWithoutStore ? [] : !grants.activity
    ? (isAdIntegrationsAllowed(planName, grants) ? ["salla", "zid", "shopify"] : ["salla"])
    : grants.activity === "store" || grants.features.includes("storeIntegrations")
      ? (["salla", "zid", "shopify"] as StoreName[]).filter((store) => isStoreIntegrationAllowed(planName, grants, store))
      : [];
  const hidden = new Set<ViewKey>(grants.hidden ?? []);
  // The integrations page goes when it would have nothing to show, and stays when the platform team opened something on it.
  if (firstPackageWithoutStore) hidden.add("integrations");
  else if (grants.activity) {
    if (!stores.length && !adIntegrations) hidden.add("integrations");
    else hidden.delete("integrations");
  }
  if (!grants.views.includes(REAL_ESTATE_PROJECTS_VIEW)) hidden.add(REAL_ESTATE_PROJECTS_VIEW);
  // The leads page has the ad links as a tab; the page of their own is for a workspace without it.
  else hidden.add("adLinks");
  const hiddenViews = Array.from(hidden);
  return {
    planName: planName ?? "",
    // A hidden section is not shown as locked either: it does not exist for this workspace.
    lockedViews: lockedViewsForPlan(planName).filter((view) => !grants.views.includes(view) && !hiddenViews.includes(view)),
    hiddenViews,
    allowedChannels,
    botNodeTypes: restriction && !unlimitedBot ? (restriction.botNodeTypes === "*" ? "*" : [...restriction.botNodeTypes, ...extraSteps]) : "*",
    botMaxSteps: grants.numbers.botMaxSteps ?? (restriction && !unlimitedBot ? restriction.botMaxSteps : null),
    basicReports: (restriction?.basicReports ?? false) && !grants.features.includes("fullReports"),
    reportsExcel: (restriction?.reportsExcel ?? true) || grants.features.includes("reportsExcel"),
    isTrial,
    adIntegrations,
    adPlatforms,
    stores,
    blockedExtras: grants.blocked ?? [],
    whatsappApiNumber: isWhatsAppApiNumberAllowed(planName, grants),
    activity: grants.activity,
    recurringCampaigns: isRecurringCampaignAllowed(planName, grants),
    advancedSegments: isAdvancedSegmentAllowed(planName, grants)
  };
}

/** The dashboard section each of these auto-reply steps belongs to: without the section the step means nothing. */
const BOT_STEP_SECTION: Partial<Record<string, ViewKey>> = {
  "عرض الكتالوج": "catalog", "تتبع الطلب": "catalog", "أقرب فرع": "branches", "رد من قاعدة المعرفة": "knowledgeBase", "رد AI تلقائي": "ai", "تحويل لفريق": "teams"
};

/** Whether an auto-reply step is offered to this workspace: in its package, and its section is one it has. */
export function isBotStepOffered(access: Pick<PlanAccessData, "botNodeTypes" | "lockedViews" | "hiddenViews">, type: string): boolean {
  const section = BOT_STEP_SECTION[type];
  if (section && (access.lockedViews.includes(section) || access.hiddenViews.includes(section))) return false;
  return access.botNodeTypes === "*" || access.botNodeTypes.includes(type);
}

/**
 * Checks a bot flow against a plan. Only steps that are NEW (not already in
 * `existing`) are judged, so a customer who already built a richer bot
 * before the plan was tightened keeps it working and can still edit it.
 */
export function validateBotNodesForPlan(
  planName: string | null | undefined,
  nodes: Array<{ id?: string; type: string }>,
  existing: Array<{ id: string; type: string }>,
  grants: Grants = NO_GRANTS
): { ok: true } | { ok: false; error: string } {
  const restriction = getPlanRestriction(planName);
  if (!restriction || grants.features.includes("unlimitedBot")) return { ok: true };
  const allowedTypes = restriction.botNodeTypes === "*" ? "*" : [...restriction.botNodeTypes, ...grants.views.flatMap((view) => GRANT_BOT_STEPS[view] ?? [])];

  const existingTypeById = new Map(existing.map((node) => [node.id, node.type]));
  for (const node of nodes) {
    const isNewOrChanged = !node.id || existingTypeById.get(node.id) !== node.type;
    if (isNewOrChanged && allowedTypes !== "*" && !allowedTypes.includes(node.type)) {
      return { ok: false, error: `خطوة «${node.type}» غير متاحة في باقتك الحالية. رقِّ باقتك للاستمتاع بالمزايا.` };
    }
  }
  const stepCap = grants.numbers.botMaxSteps ?? restriction.botMaxSteps;
  if (stepCap !== null && nodes.length > stepCap && nodes.length > existing.length) {
    return { ok: false, error: `الرد الآلي في باقتك الحالية يدعم حتى ${stepCap} خطوات. رقِّ باقتك لإضافة المزيد.` };
  }
  return { ok: true };
}
