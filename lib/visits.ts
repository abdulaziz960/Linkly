// Website visits: the pure rules (which pages count, who is a bot, how a visit is described, which dates a report
// covers). Saving and reading them is in lib/visit-store.ts. Days and hours are Riyadh time.

const RIYADH_MS = 3 * 60 * 60 * 1000;
export const DAY_MS = 86_400_000;

export const dayOf = (date: Date | number) => new Date(Number(date) + RIYADH_MS).toISOString().slice(0, 10);
export const hourOf = (date: Date | number) => new Date(Number(date) + RIYADH_MS).getUTCHours();
const startOfDay = (day: string) => Date.parse(`${day}T00:00:00+03:00`);
export const shiftDay = (day: string, days: number) => dayOf(startOfDay(day) + days * DAY_MS);

// ---------- Which pages count ----------

const PAGE_NAMES: Record<string, string> = {
  "/": "الرئيسية", "/features": "المميزات", "/how-it-works": "طريقة العمل", "/app": "تطبيق الجوال", "/pricing": "الأسعار", "/signup": "إنشاء حساب", "/solutions": "الحلول", "/blog": "المدونة",
  "/faq": "الأسئلة الشائعة", "/contact": "تواصل معنا", "/meeting": "حجز اجتماع", "/developers": "المطورون", "/privacy": "سياسة الخصوصية",
  "/terms": "شروط الاستخدام", "/data-deletion": "حذف البيانات"
};

/**
 * The address to count, or null. Only public pages are listed: the dashboard, the admin panel and any address that
 * carries a private code (quotes, orders, invitations, payments) must never be saved. The sign-in page is left out too:
 * the people who open it are mostly existing customers, not visitors to the website. Query strings are dropped.
 */
export function countedPath(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > 600) return null;
  let path: string;
  try { path = decodeURIComponent(raw.split(/[?#]/)[0]); } catch { return null; }
  if (path.length > 1) path = path.replace(/\/+$/, "");
  const local = path === "/en" ? "/" : path.startsWith("/en/") ? path.slice(3) : path;
  if (Object.hasOwn(PAGE_NAMES, local)) return path;
  return /^\/(blog|blog\/category|solutions|p)\/[\p{L}\p{M}\p{N}_-]{1,120}$/u.test(local) ? path : null;
}

/** The page's Arabic name when it has one; other pages are shown by address. */
export function pageName(path: string): string {
  const english = path === "/en" || path.startsWith("/en/");
  const name = PAGE_NAMES[english ? path.slice(3) || "/" : path];
  return name ? (english ? `${name} (إنجليزي)` : name) : path;
}

// ---------- Who is visiting ----------

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|scrap|phantom|selenium|puppeteer|playwright|facebookexternalhit|google-|googleother|python|curl|wget|axios|okhttp|go-http|httpclient/i;

/** Every real browser introduces itself as Mozilla/5.0; anything else, or a known robot name, is not a visitor. (Cubot is a phone brand.) */
export const isBot = (agent: string) => !/^(Mozilla|Opera)\//.test(agent) || BOT.test(agent.replace(/cubot/gi, ""));

const firstMatch = (agent: string, rules: [string, RegExp][]) => rules.find(([, rule]) => rule.test(agent))?.[0] ?? "";
const APP_BROWSERS: [string, RegExp][] = [
  ["snapchat", /Snapchat/i], ["instagram", /Instagram/i], ["tiktok", /musical_ly|BytedanceWebview|TikTok/i], ["linkedin", /LinkedInApp/i], ["facebook", /FBAN|FBAV/]
];

export function describeAgent(agent: string) {
  const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(agent) ? "tablet" : /Mobi|iPhone|iPod|Android/i.test(agent) ? "mobile" : "desktop";
  const app = firstMatch(agent, APP_BROWSERS);
  const browser = app || firstMatch(agent, [
    ["edge", /Edg(e|A|iOS)?\//], ["opera", /OPR\/|Opera/], ["samsung", /SamsungBrowser/], ["firefox", /Firefox|FxiOS/], ["chrome", /Chrome|CriOS/], ["safari", /Safari|AppleWebKit/]
  ]);
  const os = firstMatch(agent, [["ios", /iPhone|iPad|iPod/], ["android", /Android/], ["windows", /Windows/], ["macos", /Mac OS X|Macintosh/], ["linux", /Linux|CrOS/]]);
  return { device, browser, os, app };
}

// ---------- Where the visit came from ----------

const SOURCE_DOMAINS: [string, string[]][] = [
  ["gemini", ["gemini.google.com"]], ["chatgpt", ["chatgpt.com", "openai.com"]], ["perplexity", ["perplexity.ai"]], ["claude", ["claude.ai"]],
  ["bing", ["bing.com"]], ["yahoo", ["yahoo.com"]], ["duckduckgo", ["duckduckgo.com"]], ["x", ["x.com", "twitter.com", "t.co"]],
  ["instagram", ["instagram.com"]], ["facebook", ["facebook.com", "fb.com", "messenger.com"]], ["linkedin", ["linkedin.com", "lnkd.in"]],
  ["tiktok", ["tiktok.com"]], ["snapchat", ["snapchat.com"]], ["youtube", ["youtube.com", "youtu.be"]], ["whatsapp", ["whatsapp.com", "wa.me"]],
  ["telegram", ["telegram.org", "t.me"]]
];
const SOURCE_ALIASES: Record<string, string> = { ig: "instagram", fb: "facebook", meta: "facebook", twitter: "x", snap: "snapchat", adwords: "google", "google-ads": "google", "chatgpt.com": "chatgpt" };

/** A short name for the source: a campaign's utm_source first, then the site the visitor came from, then the app they opened the page in. */
export function visitSource(input: { utm?: unknown; referrer?: unknown; ownHost: string; app?: string }): string {
  const utm = typeof input.utm === "string" ? input.utm.trim().toLowerCase() : "";
  if (/^[\p{L}\p{N}._-]{1,40}$/u.test(utm)) return SOURCE_ALIASES[utm] ?? utm;
  const url = typeof input.referrer === "string" ? URL.parse(input.referrer.slice(0, 2000)) : null;
  const host = url && /^(https?|android-app):$/.test(url.protocol) ? url.hostname.toLowerCase().replace(/^www\./, "") : "";
  const own = input.ownHost.split(":")[0].replace(/^www\./, "");
  if (!host || host.length > 100 || host === own) return input.app || "direct";
  const known = SOURCE_DOMAINS.find(([, domains]) => domains.some((domain) => host === domain || host.endsWith(`.${domain}`)));
  if (known) return known[0];
  return /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host) || host.startsWith("com.google.") ? "google" : host;
}

// ---------- Where the visitor is ----------

// The load balancer adds these from the visitor's network (docs/visit-analytics.md). Empty when it cannot tell.
export const COUNTRY_HEADER = "x-linkly-country";
export const CITY_HEADER = "x-linkly-city";

export function visitPlace(headers: Headers) {
  const country = (headers.get(COUNTRY_HEADER) ?? "").trim().toUpperCase();
  const city = (headers.get(CITY_HEADER) ?? "").trim();
  return { country: /^[A-Z]{2}$/.test(country) ? country : "", city: /^[\p{L}\p{M}][\p{L}\p{M} .'’`-]{0,79}$/u.test(city) ? city : "" };
}

const CITY_NAMES: Record<string, string> = {
  riyadh: "الرياض", jeddah: "جدة", jiddah: "جدة", mecca: "مكة المكرمة", makkah: "مكة المكرمة", medina: "المدينة المنورة", madinah: "المدينة المنورة",
  dammam: "الدمام", khobar: "الخبر", dhahran: "الظهران", jubail: "الجبيل", qatif: "القطيف", hofuf: "الهفوف", mubarraz: "المبرز", ahsa: "الأحساء",
  taif: "الطائف", tabuk: "تبوك", buraydah: "بريدة", buraidah: "بريدة", unaizah: "عنيزة", unayzah: "عنيزة", khamismushait: "خميس مشيط", khamismushayt: "خميس مشيط",
  abha: "أبها", hail: "حائل", najran: "نجران", jizan: "جازان", jazan: "جازان", yanbu: "ينبع", arar: "عرعر", sakaka: "سكاكا", kharj: "الخرج", bahah: "الباحة",
  hafaralbatin: "حفر الباطن", rabigh: "رابغ", qunfudhah: "القنفذة", majmaah: "المجمعة", zulfi: "الزلفي", bisha: "بيشة",
  dubai: "دبي", abudhabi: "أبوظبي", sharjah: "الشارقة", kuwaitcity: "الكويت", doha: "الدوحة", manama: "المنامة", muscat: "مسقط", cairo: "القاهرة", alexandria: "الإسكندرية", amman: "عمّان"
};
/** The Arabic name when it is known, otherwise the name as it arrived. */
export const cityName = (city: string) => CITY_NAMES[city.toLowerCase().replace(/^(al|ar|at|ad)[ -]/, "").replace(/[^a-z]/g, "")] ?? city;

// ---------- Which dates a report covers ----------

export const VISIT_RANGES = [
  { value: "today", label: "اليوم" }, { value: "yesterday", label: "أمس" }, { value: "7d", label: "آخر 7 أيام" }, { value: "30d", label: "آخر 30 يومًا" },
  { value: "month", label: "هذا الشهر" }, { value: "last-month", label: "الشهر الماضي" }, { value: "90d", label: "آخر 90 يومًا" }, { value: "12m", label: "آخر سنة" }
] as const;
type Preset = (typeof VISIT_RANGES)[number]["value"];
/** "day" is one chosen day, "custom" a chosen from-to. */
export type VisitRange = Preset | "day" | "custom";
export type VisitPeriod = { range: VisitRange; from: string; to: string; days: number; start: string; end: string; previousStart: string; previousEnd: string };
/** "On the website now" means a page was opened within this many minutes. */
export const NOW_MINUTES = 5;

function presetDays(range: Preset, today: string): [string, string] {
  const yesterday = shiftDay(today, -1);
  const lastMonthEnd = shiftDay(`${today.slice(0, 8)}01`, -1);
  switch (range) {
    case "today": return [today, today];
    case "yesterday": return [yesterday, yesterday];
    case "7d": return [shiftDay(today, -6), today];
    case "30d": return [shiftDay(today, -29), today];
    case "month": return [`${today.slice(0, 8)}01`, today];
    case "last-month": return [`${lastMonthEnd.slice(0, 8)}01`, lastMonthEnd];
    case "90d": return [shiftDay(today, -89), today];
    case "12m": return [shiftDay(today, -364), today];
  }
}
const MAX_DAYS = 366;

const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayOf(startOfDay(value) || 0) === value;

/**
 * The chosen dates and the same length of time just before them. A period that includes today stops at this moment,
 * and so does the one it is compared with, so a morning is never compared with a whole day.
 */
export function visitPeriod(query: { range?: unknown; day?: unknown; from?: unknown; to?: unknown }, now: Date): VisitPeriod {
  const today = dayOf(now);
  let range: VisitRange = VISIT_RANGES.find((item) => item.value === query.range)?.value ?? "30d";
  let [from, to] = presetDays(range, today);
  if (isDay(query.day) && query.day <= today) {
    range = "day";
    from = to = query.day;
  } else if (isDay(query.from) && isDay(query.to) && query.from <= query.to && query.from <= today) {
    range = "custom";
    to = query.to > today ? today : query.to;
    const earliest = shiftDay(to, 1 - MAX_DAYS);
    from = query.from < earliest ? earliest : query.from;
  }
  const start = startOfDay(from);
  const days = Math.round((startOfDay(to) - start) / DAY_MS) + 1;
  const end = Math.min(now.getTime() + 1, start + days * DAY_MS);
  const iso = (ms: number) => new Date(ms).toISOString();
  return { range, from, to, days, start: iso(start), end: iso(end), previousStart: iso(start - days * DAY_MS), previousEnd: iso(end - days * DAY_MS) };
}

/** Percentage change, or null when there is nothing to compare with. */
export const visitChange = (current: number, previous: number) => (previous > 0 ? ((current - previous) / previous) * 100 : null);
