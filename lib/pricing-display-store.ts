// Keeps the platform team's changes to how packages are shown (lib/pricing-display.ts). Only what differs from the
// built-in text is stored, so a later change to the built-in text still reaches everything that was not rewritten.

import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { BUSINESS_ACTIVITIES, ACTIVITY_LABELS, isBusinessActivity, type BusinessActivity } from "./business-activity";
import { defaultCardText } from "./activity-pricing";
import { planFeatures, type PlanNumbers } from "./plan-features";
import { EMPTY_DISPLAY, NO_FEATURED, itemsKey, type ActivityText, type ItemLists, type PlanText, type PricingDisplay } from "./pricing-display";

export const NAME_MAX = 40;
export const AUDIENCE_MAX = 200;
export const ITEM_MAX = 160;
export const ITEMS_MAX = 30;

// No schema migration runs in production, so the table is created on first use.
let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= (async () => {
    await ensureSchema();
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS pricing_display (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

// The public pages ask on every visit; a change reaches other server instances within this time.
const CACHE_MS = 30_000;
let cache: { at: number; display: PricingDisplay } | null = null;
let generation = 0;
export function clearPricingDisplayCache() {
  cache = null;
  generation++;
}

const line = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const lines = (value: unknown): string[] => (typeof value === "string" ? value.split(/\r?\n/) : Array.isArray(value) ? value : [])
  .map((item) => line(item, ITEM_MAX)).filter(Boolean).slice(0, ITEMS_MAX);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? value as Record<string, unknown> : {});

async function load(): Promise<PricingDisplay> {
  await ensureTable();
  const rows = await prisma.$queryRaw<Array<{ key: string; value: string }>>`SELECT key, value FROM pricing_display`;
  const display: PricingDisplay = { plans: {}, featured: "", activities: {}, order: [], items: {} };
  for (const row of rows) {
    let value: unknown;
    try {
      value = JSON.parse(row.value);
    } catch {
      continue;
    }
    const data = record(value);
    if (row.key === "featured") display.featured = line(value, 120);
    else if (row.key === "activities") {
      for (const entry of Array.isArray(value) ? value : []) {
        const item = record(entry);
        if (!isBusinessActivity(item.activity)) continue;
        display.order.push(item.activity);
        display.activities[item.activity] = { ar: line(item.ar, NAME_MAX), en: line(item.en, NAME_MAX), hidden: item.hidden === true };
      }
    } else if (row.key.startsWith("plan:")) {
      display.plans[row.key.slice(5)] = { nameAr: line(data.nameAr, NAME_MAX), nameEn: line(data.nameEn, NAME_MAX), audienceAr: line(data.audienceAr, AUDIENCE_MAX), audienceEn: line(data.audienceEn, AUDIENCE_MAX) };
    } else if (row.key.startsWith("items:")) display.items[row.key.slice(6)] = { ar: lines(data.ar), en: lines(data.en) };
  }
  return display;
}

/** Never throws: a database problem just shows the built-in texts. */
export async function getPricingDisplay(): Promise<PricingDisplay> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.display;
  const version = generation;
  try {
    const display = await load();
    // A save during the read must not be replaced by what was there before it.
    if (version === generation) cache = { at: Date.now(), display };
    return display;
  } catch (error) {
    console.error("Pricing display read failed, using built-in texts", error);
    return cache?.display ?? EMPTY_DISPLAY;
  }
}

async function write(key: string, value: unknown | null) {
  await ensureTable();
  if (value === null) await prisma.$executeRaw`DELETE FROM pricing_display WHERE key = ${key}`;
  else {
    const text = JSON.stringify(value);
    const now = new Date().toISOString();
    await prisma.$executeRaw`INSERT INTO pricing_display (key, value, updated_at) VALUES (${key}, ${text}, ${now})
      ON CONFLICT (key) DO UPDATE SET value = ${text}, updated_at = ${now}`;
  }
  clearPricingDisplayCache();
}

export type SaveResult = { ok: true } | { ok: false; error: string };
type Plan = PlanNumbers & { name: string };

/** A plan's shown name and description. A blank field, or one equal to the built-in text, keeps the built-in one. */
export async function savePlanText(plan: Plan, input: unknown): Promise<SaveResult> {
  const data = record(input);
  const built = planFeatures[plan.name];
  const field = (key: keyof PlanText, max: number, original: string | undefined) => {
    const value = line(data[key], max);
    return value === original ? "" : value;
  };
  const text: PlanText = {
    nameAr: field("nameAr", NAME_MAX, built?.shortName.ar ?? plan.name),
    nameEn: field("nameEn", NAME_MAX, built?.shortName.en ?? plan.name),
    audienceAr: field("audienceAr", AUDIENCE_MAX, built?.audience.ar),
    audienceEn: field("audienceEn", AUDIENCE_MAX, built?.audience.en)
  };
  await write(`plan:${plan.name}`, Object.values(text).some(Boolean) ? text : null);
  return { ok: true };
}

/** The highlighted package: "" for the built-in choice, NO_FEATURED for none, or one of the plans. */
export async function saveFeatured(value: unknown, plans: Plan[]): Promise<SaveResult> {
  const name = typeof value === "string" ? value : "";
  if (name && name !== NO_FEATURED && !plans.some((plan) => plan.name === name)) return { ok: false, error: "الباقة غير موجودة" };
  await write("featured", name || null);
  return { ok: true };
}

/** The activities' order, names and visibility, all of them at once. */
export async function saveActivities(input: unknown): Promise<SaveResult> {
  const list = (Array.isArray(input) ? input : []).map(record);
  const keys = list.map((item) => item.activity);
  if (list.length !== BUSINESS_ACTIVITIES.length || !BUSINESS_ACTIVITIES.every((activity) => keys.includes(activity))) return { ok: false, error: "قائمة الأنشطة غير مكتملة، حدّث الصفحة وأعد المحاولة" };
  const rows = list.map((item) => {
    const activity = item.activity as BusinessActivity;
    const name = (lang: "ar" | "en") => {
      const value = line(item[lang], NAME_MAX);
      return value === ACTIVITY_LABELS[activity][lang] ? "" : value;
    };
    const text: ActivityText = { ar: name("ar"), en: name("en"), hidden: item.hidden === true };
    return { activity, ...text };
  });
  if (rows.some((row) => row.activity === "other" && row.hidden)) return { ok: false, error: "«نشاط آخر» لا يُخفى، لأنه خيار من لا يجد نشاطه" };
  const untouched = rows.every((row, index) => row.activity === BUSINESS_ACTIVITIES[index] && !row.ar && !row.en && !row.hidden);
  await write("activities", untouched ? null : rows);
  return { ok: true };
}

/** One package's bullets for one activity. A language left blank, or equal to the built-in text, keeps the built-in one. */
export async function saveCardText(activity: unknown, plan: Plan, input: unknown): Promise<SaveResult> {
  if (!isBusinessActivity(activity)) return { ok: false, error: "نشاط غير معروف" };
  const data = record(input);
  const display = await getPricingDisplay();
  const own = (lang: "ar" | "en") => {
    const written = lines(data[lang]);
    return written.join("\n") === defaultCardText(activity, plan, lang, display).join("\n") ? [] : written;
  };
  const items: ItemLists = { ar: own("ar"), en: own("en") };
  await write(`items:${itemsKey(activity, plan.name)}`, items.ar.length || items.en.length ? items : null);
  return { ok: true };
}
