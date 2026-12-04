// What the pricing page says to each kind of business: its package cards and its comparison table. The numbers (price,
// users, channels, message allowance) still come from the live Plan rows. What is written here has to match what
// lib/business-activity.ts and lib/plan-access.ts enforce - tests/activity-pricing.test.ts keeps them together.

import { INDIVIDUALS_PLAN, LARGE_ORG_PLAN, PLAN_ORDER, REGULAR_PLAN, SMALL_ORG_PLAN, isViewLockedForPlan } from "./plan-access";
import { ACTIVITY_START_PLAN, type BusinessActivity } from "./business-activity";
import { BY_AGREEMENT, WHATSAPP_ONE_WAY, WHATSAPP_TWO_WAYS, buildPlanDynamicItems, getPlanDisplayItems, planFeatures, type PlanNumbers } from "./plan-features";
import { EMPTY_DISPLAY, itemsKey, shownActivity, shownPlanName, type PricingDisplay } from "./pricing-display";
import { COMPARISON_ROWS, WHATSAPP_API_ROW, type ComparisonCell, type ComparisonRow } from "./plan-comparison";

type Text = { ar: string; en: string };
const t = (ar: string, en: string): Text => ({ ar, en });
type PerTier = Partial<Record<string, Text[]>>;

// ---- Cards

const catalogFirst = [
  t("قائمة المنتجات والطلب من واتساب (حتى 100 منتج)", "Product menu and ordering on WhatsApp (up to 100 products)"),
  t("الدفع الإلكتروني أو عند الاستلام", "Online payment or cash on delivery"),
  t("التوصيل وأكواد الخصم", "Delivery and discount codes")
];

const AD_LINKS = (ar: string, en: string) => t(`روابط الإعلانات: تعرف من أي إعلان جاءك ${ar}`, `Ad links: see which ad each ${en} came from`);
// Meta lead forms come from the regular package for every business; the results sent back to Meta come with it.
const META_ADS = t("إعلانات ميتا: استقبال العملاء والتحويلات", "Meta ads: receive leads and send conversions");
const ALL_ADS = t("إعلانات سناب شات وتيك توك", "Snapchat and TikTok ads");

/** The business's own features, per package. A package lists what it adds to the one before it. */
const OWN: Record<BusinessActivity, PerTier> = {
  food: {
    [REGULAR_PLAN]: [catalogFirst[0]!, AD_LINKS("العميل", "customer"), META_ADS, ...catalogFirst.slice(1), t("أقرب فرع للعميل (حتى 30 فرعًا)", "Nearest branch for the customer (up to 30 branches)")],
    [SMALL_ORG_PLAN]: [t("حتى 200 منتج", "Up to 200 products"), t("برنامج الولاء", "Loyalty program"), t("إقفال اليوم وورديات الكاشير", "Daily closing and cashier shifts"), t("حتى 65 فرعًا", "Up to 65 branches")],
    [LARGE_ORG_PLAN]: [t("حتى 300 منتج", "Up to 300 products"), t("حتى 100 فرع", "Up to 100 branches"), ALL_ADS, t("واجهة API لربط منصة خارجية أو نظام", "API to connect an external platform or system")]
  },
  online: {
    [REGULAR_PLAN]: [catalogFirst[0]!, AD_LINKS("العميل", "customer"), META_ADS, ...catalogFirst.slice(1)],
    [SMALL_ORG_PLAN]: [t("حتى 200 منتج", "Up to 200 products"), t("برنامج الولاء", "Loyalty program"), t("إقفال اليوم", "Daily closing")],
    [LARGE_ORG_PLAN]: [t("حتى 300 منتج", "Up to 300 products"), ALL_ADS, t("واجهة API لربط منصة خارجية أو نظام", "API to connect an external platform or system")]
  },
  store: {
    [INDIVIDUALS_PLAN]: [t("ربط متجر سلة", "Salla store link"), t("ربط متجر زد", "Zid store link"), AD_LINKS("العميل", "customer"), t("إشعارات الطلب والشحن على واتساب", "Order and shipping notifications on WhatsApp"), t("استرجاع السلات المتروكة", "Abandoned-cart recovery")],
    [REGULAR_PLAN]: [META_ADS],
    [LARGE_ORG_PLAN]: [ALL_ADS, t("واجهة API وWebhooks لربط أنظمتك", "API and webhooks for your systems")]
  },
  clinic: {
    [REGULAR_PLAN]: [t("حتى 3 أطباء وفرع واحد", "Up to 3 doctors and 1 branch"), t("مواعيد الأطباء بلا تعارض", "Doctor appointments without clashes"), AD_LINKS("المراجع", "patient"), t("إعلانات ميتا: استقبال المراجعين المحتملين", "Meta ads: receive prospective patients"), t("حجز المراجع بنفسه من واتساب", "Patients book themselves on WhatsApp"), t("تذكير وتأكيد وتغيير الموعد", "Reminders, confirmation and rescheduling"), t("ملفات المراجعين", "Patient files")],
    [SMALL_ORG_PLAN]: [t("حتى 10 أطباء و3 فروع", "Up to 10 doctors and 3 branches"), t("إحصائيات المراجعين والمواعيد", "Patient and appointment statistics")],
    [LARGE_ORG_PLAN]: [t("أطباء بلا حد وحتى 50 فرعًا", "Unlimited doctors and up to 50 branches"), ALL_ADS, t("واجهة API لربط منصة خارجية أو نظام العيادة", "API to connect an external platform or your clinic system")]
  },
  realestate: {
    [REGULAR_PLAN]: [t("حتى مشروعين", "Up to 2 projects"), t("العملاء المحتملون ومراحل البيع", "Leads and sales stages"), AD_LINKS("العميل", "customer"), META_ADS, t("المشاريع والوحدات", "Projects and units"), t("جدولة الزيارات وتذكيرها", "Visit scheduling and reminders")],
    [SMALL_ORG_PLAN]: [t("حتى 10 مشاريع", "Up to 10 projects"), t("إحصائيات العملاء المحتملين والزيارات", "Lead and visit statistics")],
    [LARGE_ORG_PLAN]: [t("مشاريع بلا حد", "Unlimited projects"), ALL_ADS, t("واجهة API لربط منصة خارجية أو نظام", "API to connect an external platform or system")]
  },
  cars: {
    [REGULAR_PLAN]: [t("طلبات العملاء: كاش وتمويل وتمارا", "Customer requests: cash, financing and Tamara"), t("نموذج طلب جاهز من لنكلي (حتى 10 سيارات بفئاتها وألوانها وأسعارها)", "A ready-made Linkly order form (up to 10 cars with trims, colours and prices)"), t("حالة لكل طلب وإسناده لموظف المبيعات", "A status for every request, assigned to a sales employee"), AD_LINKS("العميل", "customer"), META_ADS],
    [SMALL_ORG_PLAN]: [t("حتى 25 سيارة في نموذج الطلب", "Up to 25 cars on the order form"), t("تقرير المبيعات حسب طريقة الدفع والموظف", "Sales report by payment method and employee")],
    [LARGE_ORG_PLAN]: [t("حتى 50 سيارة في نموذج الطلب", "Up to 50 cars on the order form"), t("واجهة API لربط موقعك أو نظامك مباشرة: استقبال الطلبات وتحديث حالتها", "API to connect your website or system directly: receive requests and sync their status"), ALL_ADS]
  },
  other: {
    [INDIVIDUALS_PLAN]: [AD_LINKS("العميل", "customer")],
    [REGULAR_PLAN]: [META_ADS],
    [LARGE_ORG_PLAN]: [ALL_ADS, t("واجهة API لربط منصة خارجية أو نظام", "API to connect an external platform or system")]
  }
};

/** What every kind of business gets, per package (channels, users and message allowance come from the Plan row). */
const COMMON: PerTier = {
  [INDIVIDUALS_PLAN]: [t("صندوق محادثات موحد", "Shared inbox"), t("رد آلي بسيط (حتى 6 خطوات)", "Simple auto-reply (up to 6 steps)"), t("وسوم وردود سريعة وقوالب", "Tags, quick replies and templates"), t("تقرير أساسي", "Basic report")],
  [REGULAR_PLAN]: [t("رد آلي 15 خطوة وساعات عمل", "Auto-reply up to 15 steps and work hours"), t("فريقان وتوزيع المحادثات", "2 teams and routing"), t("حملات وتقسيم العملاء", "Campaigns and segments"), t("مساعد AI بمفتاحك وتصعيد المحادثات", "AI assistant with your own key, and escalation")],
  [SMALL_ORG_PLAN]: [t("رد آلي بلا حد وأتمتة", "Unlimited auto-reply and automation"), t("مساعد AI وقاعدة معرفة", "AI assistant and knowledge base"), t("حملات متكررة", "Recurring campaigns"), t("تقارير الأداء ومركز العمليات", "Performance reports and operations center")],
  [LARGE_ORG_PLAN]: [t("تصدير Excel ودعم أولوية", "Excel export and priority support")]
};

/** The first card of a business whose packages start above the cheapest one lists everything, as nothing comes before it. */
const FIRST_COMMON: Text[] = [
  t("صندوق محادثات موحد", "Shared inbox"), ...COMMON[REGULAR_PLAN]!, t("وسوم وردود سريعة وقوالب", "Tags, quick replies and templates"), t("تقرير أساسي", "Basic report")
];

const CUSTOM_ITEMS = (activity: BusinessActivity, display: PricingDisplay): Text[] => [
  t(`كل خصائص ${shownActivity(activity, "ar", display).label}`, `Every feature for ${shownActivity(activity, "en", display).label.toLowerCase()}`),
  t("عدد المستخدمين والقنوات حسب الاتفاق", "Users and channels by agreement"),
  t("رسائل تسويقية بلا حدود", "Unlimited marketing messages"),
  t("علامتك التجارية على اللوحة", "Your own brand on the dashboard"),
  t("مدير حساب ودعم مخصص", "Account manager and dedicated support")
];

type CardParts = {
  /** The users line, from the live plan. */
  users: string[];
  /** "Everything in the package before, plus". */
  before: string[];
  /** How WhatsApp connects: said on the first package and the one after it, whatever text the platform team wrote. */
  whatsapp: string[];
  own: string[];
  /** Channels and message allowances, from the live plan. */
  numbers: string[];
  common: string[];
};

function cardParts(activity: BusinessActivity, plan: PlanNumbers & { name: string }, lang: "ar" | "en", display: PricingDisplay): CardParts {
  const none: CardParts = { users: [], before: [], whatsapp: [], own: [], numbers: [], common: [] };
  const features = planFeatures[plan.name];
  if (features?.custom) {
    const written = (lang === "ar" ? plan.featureItemsAr : plan.featureItemsEn)?.trim();
    // A text the platform team wrote for the quote card is general; it is used only when nothing is written for this business.
    return { ...none, own: activity === "other" && written ? getPlanDisplayItems(plan, lang) : CUSTOM_ITEMS(activity, display).map((item) => item[lang]) };
  }
  const tier = PLAN_ORDER.indexOf(plan.name);
  // A plan the platform team made itself keeps its own text.
  if (tier === -1) {
    const [users, ...numbers] = buildPlanDynamicItems(plan, lang);
    return { ...none, users: [users!], numbers, common: getPlanDisplayItems(plan, lang).slice(numbers.length + 1) };
  }
  const start = PLAN_ORDER.indexOf(ACTIVITY_START_PLAN[activity]);
  const [users, ...numbers] = buildPlanDynamicItems(plan, lang, { skipQuota: isViewLockedForPlan(plan.name, "campaigns") });
  const first = tier === start;
  const previous = !first && tier > 0 ? shownPlanName(PLAN_ORDER[tier - 1]!, lang, display) : "";
  return {
    users: [users!],
    before: previous ? [lang === "ar" ? `كل ما في ${previous}، ومعه:` : `Everything in ${previous}, plus:`] : [],
    whatsapp: tier <= start ? [WHATSAPP_ONE_WAY[lang]] : tier === start + 1 ? [WHATSAPP_TWO_WAYS[lang]] : [],
    own: (OWN[activity][plan.name] ?? []).map((item) => item[lang]),
    numbers,
    common: (first && tier > 0 ? FIRST_COMMON : COMMON[plan.name] ?? []).map((item) => item[lang])
  };
}

/** The built-in text of a card that the platform team may rewrite: everything but the lines made from the live plan. */
export function defaultCardText(activity: BusinessActivity, plan: PlanNumbers & { name: string }, lang: "ar" | "en", display: PricingDisplay = EMPTY_DISPLAY): string[] {
  const { own, common } = cardParts(activity, plan, lang, display);
  return [...own, ...common];
}

/** The bullets of one package card for one kind of business. */
export function activityPlanItems(activity: BusinessActivity, plan: PlanNumbers & { name: string }, lang: "ar" | "en", display: PricingDisplay = EMPTY_DISPLAY): string[] {
  const { users, before, whatsapp, own, numbers, common } = cardParts(activity, plan, lang, display);
  // On a business's first card the way WhatsApp connects is read before the folded list; later it follows the new features.
  const [early, late] = before.length ? [[], whatsapp] : [whatsapp, []];
  const written = display.items[itemsKey(activity, plan.name)]?.[lang];
  if (written?.length) return [...users, ...early, ...before, ...written, ...late, ...numbers];
  return [...users, ...early, ...before, ...own, ...late, ...numbers, ...common];
}

// ---- Comparison table

const no = false;
const note = (ar: string, en: string): ComparisonCell => ({ ar, en });
/** Cells in PLAN_ORDER: included from the given tier up. */
const from = (tier: number): ComparisonCell[] => PLAN_ORDER.map((_, index) => index >= tier);
const sizes = (values: Array<string | ComparisonCell>): ComparisonCell[] => [no, ...values.map((value) => (typeof value === "string" ? note(value, value) : value)), BY_AGREEMENT];
const upTo = (count: number) => note(`حتى ${count}`, `Up to ${count}`);
const unlimited = note("بلا حد", "Unlimited");

const catalogRows = (shifts: Text): ComparisonRow[] => [
  { ar: "عدد المنتجات", en: "Products", cells: sizes([upTo(100), upTo(200), upTo(300)]) },
  { ar: "قائمة المنتجات والطلب من واتساب", en: "Product menu and ordering on WhatsApp", cells: from(1) },
  { ar: "الدفع الإلكتروني أو عند الاستلام", en: "Online payment or cash on delivery", cells: from(1) },
  { ar: "التوصيل وأكواد الخصم", en: "Delivery and discount codes", cells: from(1) },
  { ar: "برنامج الولاء", en: "Loyalty program", cells: from(2) },
  { ...shifts, cells: from(2) }
];

const OWN_ROWS: Partial<Record<BusinessActivity, ComparisonRow[]>> = {
  food: catalogRows(t("إقفال اليوم وورديات الكاشير", "Daily closing and cashier shifts")),
  online: catalogRows(t("إقفال اليوم", "Daily closing")),
  clinic: [
    { ar: "عدد الأطباء", en: "Doctors", cells: sizes(["3", "10", unlimited]) },
    { ar: "عدد فروع العيادة", en: "Clinic branches", cells: sizes(["1", "3", "50"]) },
    { ar: "مواعيد الأطباء بلا تعارض", en: "Doctor appointments without clashes", cells: from(1) },
    { ar: "حجز المراجع بنفسه من واتساب", en: "Patients book themselves on WhatsApp", cells: from(1) },
    { ar: "تذكير وتأكيد وتغيير الموعد", en: "Reminders, confirmation and rescheduling", cells: from(1) },
    { ar: "ملفات المراجعين", en: "Patient files", cells: from(1) },
    { ar: "إحصائيات المراجعين والمواعيد", en: "Patient and appointment statistics", cells: from(2) }
  ],
  realestate: [
    { ar: "عدد المشاريع", en: "Projects", cells: sizes(["2", "10", unlimited]) },
    { ar: "العملاء المحتملون ومراحل البيع", en: "Leads and sales stages", cells: from(1) },
    { ar: "المشاريع والوحدات", en: "Projects and units", cells: from(1) },
    { ar: "جدولة الزيارات وتذكيرها", en: "Visit scheduling and reminders", cells: from(1) },
    { ar: "إحصائيات العملاء المحتملين والزيارات", en: "Lead and visit statistics", cells: from(2) }
  ],
  cars: [
    { ar: "طلبات العملاء (كاش وتمويل وتمارا)", en: "Customer requests (cash, financing, Tamara)", cells: from(1) },
    { ar: "حالة لكل طلب وإسناده للموظف", en: "A status and an employee for every request", cells: from(1) },
    { ar: "نموذج طلب جاهز من لنكلي (رابط للموقع والإعلانات)", en: "Ready-made Linkly order form (a link for website and ads)", cells: from(1) },
    { ar: "عدد السيارات في نموذج الطلب", en: "Cars on the order form", cells: sizes([upTo(10), upTo(25), upTo(50)]) },
    { ar: "تقرير المبيعات حسب طريقة الدفع والموظف", en: "Sales report by payment method and employee", cells: from(2) },
    { ar: "ربط موقعك أو نظامك مباشرة وتحديث الحالة", en: "Direct website or system connection with status updates", cells: from(3) }
  ]
};

const AD_ROW: ComparisonRow = { ar: "تكاملات منصات الإعلانات (استقبال العملاء المحتملين)", en: "Ad-platform integrations (receiving leads)", cells: [no, note("ميتا", "Meta"), note("ميتا", "Meta"), note("ميتا وسناب شات وتيك توك", "Meta, Snapchat and TikTok"), BY_AGREEMENT] };
const ENABLED_WHEN_LINKED = note("عند تفعيل الربط", "When enabled");

/** The comparison table of one kind of business: the general table without what it does not see, plus its own rows. */
export function activityComparisonRows(activity: BusinessActivity, display: PricingDisplay = EMPTY_DISPLAY): ComparisonRow[] {
  const rows: ComparisonRow[] = [];
  let inStores = false;
  for (const row of COMPARISON_ROWS) {
    if (row.heading) inStores = row.en.startsWith("Store integrations");
    if (inStores && activity !== "store") continue;
    if (row.view === "catalog") continue;
    if (row.view === "branches" && (activity === "store" || activity === "online" || activity === "clinic")) continue;
    if (row.ar === WHATSAPP_API_ROW.ar) rows.push({ ...row, cells: PLAN_ORDER.map((_, index) => index > PLAN_ORDER.indexOf(ACTIVITY_START_PLAN[activity])) });
    else if (row.en.startsWith("Ad-platform integrations")) rows.push(AD_ROW);
    else if (activity === "store" && row.en.startsWith("Zid integration")) rows.push({ ...row, cells: PLAN_ORDER.map(() => ENABLED_WHEN_LINKED) });
    else rows.push(row);
  }
  const own = OWN_ROWS[activity];
  return own ? [{ ar: shownActivity(activity, "ar", display).label, en: shownActivity(activity, "en", display).label, heading: true }, ...own, ...rows] : rows;
}
