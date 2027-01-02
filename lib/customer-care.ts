// Customer care for WhatsApp (catalog) orders: welcome, win-back, birthday, tiers, quiet-hour offers, a rating after
// the order, a weekly summary for the owner, and dine-in table orders. Everything is off until the merchant turns it on.
// Inside WhatsApp's 24h window a message goes as written; outside it, inside the merchant's one-variable template.

import { randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { ensureCatalogSchema } from "./catalog-schema";
import { createDiscount } from "./catalog-discounts";
import { catalogExtraBlockedMessage } from "./plan-access-server";
import { buildInsights, monthlyRetention, type CustomerInsight, type InsightOrder } from "./customer-insights";
import { whatsappThreadIds } from "./whatsapp-inbox";

export type CareSettings = {
  templateName: string;
  stoppedDays: number;
  welcome: { enabled: boolean; text: string };
  winback: { enabled: boolean; percent: number; validDays: number; text: string };
  birthday: { enabled: boolean; percent: number; validDays: number; text: string };
  tiers: { enabled: boolean; silverOrders: number; goldOrders: number; silverPercent: number; goldPercent: number };
  quiet: { enabled: boolean; from: string; to: string; percent: number; text: string };
  rating: { enabled: boolean; afterMinutes: number; googleUrl: string; enabledAt: string };
  weekly: { enabled: boolean; ownerPhone: string };
};

export const DEFAULT_CARE: CareSettings = {
  templateName: "",
  stoppedDays: 45,
  welcome: { enabled: false, text: "سعدنا بأول طلب لك يا {name} 🤍 نتمنى يعجبك، وننتظرك مرة ثانية." },
  winback: { enabled: false, percent: 15, validDays: 7, text: "اشتقنا لك يا {name} 🤍 {favorite} في انتظارك، وعليه خصم {percent}% بالكود {code} (صالح حتى {date})." },
  birthday: { enabled: false, percent: 20, validDays: 7, text: "كل عام وأنت بخير يا {name} 🎂 هديتك خصم {percent}% بالكود {code} (صالح حتى {date})." },
  tiers: { enabled: false, silverOrders: 5, goldOrders: 10, silverPercent: 10, goldPercent: 15 },
  quiet: { enabled: false, from: "15:00", to: "17:00", percent: 15, text: "من {from} إلى {to} اليوم خصم {percent}% على طلبك يا {name}، بالكود {code}." },
  rating: { enabled: false, afterMinutes: 60, googleUrl: "", enabledAt: "" },
  weekly: { enabled: false, ownerPhone: "" }
};

const clamp = (value: unknown, min: number, max: number, fallback: number) => {
  const number = Number(value);
  return Number.isFinite(number) && number >= min ? Math.min(max, Math.floor(number)) : fallback;
};
const text = (value: unknown, fallback: string, max = 500) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : fallback);
const clock = (value: unknown, fallback: string) => (typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback);
const part = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});

/** Pure: a loose object (from the request or the database) into valid settings. */
export function cleanCareSettings(input: unknown): CareSettings {
  const source = part(input);
  const d = DEFAULT_CARE;
  const welcome = part(source.welcome), winback = part(source.winback), birthday = part(source.birthday), tiers = part(source.tiers), quiet = part(source.quiet), rating = part(source.rating), weekly = part(source.weekly);
  const silverOrders = clamp(tiers.silverOrders, 2, 100, d.tiers.silverOrders);
  const url = typeof rating.googleUrl === "string" && /^https:\/\/\S{4,400}$/.test(rating.googleUrl.trim()) ? rating.googleUrl.trim() : "";
  return {
    templateName: typeof source.templateName === "string" ? source.templateName.trim().slice(0, 512) : "",
    stoppedDays: clamp(source.stoppedDays, 7, 365, d.stoppedDays),
    welcome: { enabled: welcome.enabled === true, text: text(welcome.text, d.welcome.text) },
    winback: { enabled: winback.enabled === true, percent: clamp(winback.percent, 1, 90, d.winback.percent), validDays: clamp(winback.validDays, 1, 90, d.winback.validDays), text: text(winback.text, d.winback.text) },
    birthday: { enabled: birthday.enabled === true, percent: clamp(birthday.percent, 1, 90, d.birthday.percent), validDays: clamp(birthday.validDays, 1, 90, d.birthday.validDays), text: text(birthday.text, d.birthday.text) },
    tiers: { enabled: tiers.enabled === true, silverOrders, goldOrders: Math.max(silverOrders + 1, clamp(tiers.goldOrders, 3, 500, d.tiers.goldOrders)), silverPercent: clamp(tiers.silverPercent, 1, 90, d.tiers.silverPercent), goldPercent: clamp(tiers.goldPercent, 1, 90, d.tiers.goldPercent) },
    quiet: { enabled: quiet.enabled === true, from: clock(quiet.from, d.quiet.from), to: clock(quiet.to, d.quiet.to), percent: clamp(quiet.percent, 1, 90, d.quiet.percent), text: text(quiet.text, d.quiet.text) },
    rating: { enabled: rating.enabled === true, afterMinutes: clamp(rating.afterMinutes, 5, 1380, d.rating.afterMinutes), googleUrl: url, enabledAt: typeof rating.enabledAt === "string" ? rating.enabledAt : "" },
    weekly: { enabled: weekly.enabled === true, ownerPhone: typeof weekly.ownerPhone === "string" ? weekly.ownerPhone.replace(/\D/g, "").replace(/^00/, "").slice(0, 15) : "" }
  };
}

let ready: Promise<void> | null = null;
function ensureTables() {
  ready ??= ensureCatalogSchema().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

export async function getCareSettings(tenantId: string): Promise<CareSettings> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ settings_json: string }>>`SELECT settings_json FROM customer_care_settings WHERE tenant_id = ${tenantId} LIMIT 1`;
  try {
    return cleanCareSettings(rows[0] ? JSON.parse(rows[0].settings_json) : {});
  } catch {
    return cleanCareSettings({});
  }
}

export async function saveCareSettings(tenantId: string, input: unknown, now = new Date()): Promise<CareSettings> {
  const before = await getCareSettings(tenantId);
  const next = cleanCareSettings(input);
  // Ratings are asked only for orders from the moment the option was turned on, never for the whole history.
  next.rating.enabledAt = next.rating.enabled ? before.rating.enabledAt || now.toISOString() : "";
  const json = JSON.stringify(next);
  const stamp = now.toISOString();
  await prisma.$executeRaw`INSERT INTO customer_care_settings (tenant_id, settings_json, updated_at) VALUES (${tenantId}, ${json}, ${stamp}) ON CONFLICT (tenant_id) DO UPDATE SET settings_json = ${json}, updated_at = ${stamp}`;
  return next;
}

/** Paid and fulfilled chat orders with their lines, the raw material of every insight. */
export async function insightOrders(tenantId: string): Promise<InsightOrder[]> {
  await ensureTables();
  const rows = await prisma.catalogOrder.findMany({ where: { tenantId, status: { in: ["paid", "fulfilled"] } }, orderBy: { createdAt: "desc" }, take: 5000 });
  const lines = new Map<string, Array<{ name: string; quantity: number }>>();
  for (let start = 0; start < rows.length; start += 200) {
    const ids = rows.slice(start, start + 200).map((row) => row.id);
    const items = await prisma.$queryRaw<Array<{ order_id: string; product_name: string; quantity: number | bigint }>>`SELECT order_id, product_name, quantity FROM catalog_order_items WHERE order_id IN (${Prisma.join(ids)})`;
    for (const item of items) lines.set(item.order_id, [...(lines.get(item.order_id) ?? []), { name: item.product_name, quantity: Number(item.quantity) }]);
  }
  return rows.map((row) => ({ phone: row.customerPhone, name: row.customerName, total: row.total, at: row.createdAt, items: lines.get(row.id) ?? [{ name: row.productName, quantity: row.quantity }] }));
}

export async function customerInsights(tenantId: string, settings: CareSettings, now = new Date()) {
  const orders = await insightOrders(tenantId);
  const customers = buildInsights(orders, { stoppedDays: settings.stoppedDays, silverOrders: settings.tiers.silverOrders, goldOrders: settings.tiers.goldOrders }, now);
  return { orders, customers, monthly: monthlyRetention(orders, 6, now) };
}

export async function listBirthdays(tenantId: string): Promise<Map<string, { month: number; day: number }>> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ phone: string; month: number | bigint; day: number | bigint }>>`SELECT phone, month, day FROM customer_birthdays WHERE tenant_id = ${tenantId}`;
  return new Map(rows.map((row) => [row.phone, { month: Number(row.month), day: Number(row.day) }]));
}

/** month 0 removes the birthday. */
export async function setBirthday(tenantId: string, phone: string, month: number, day: number): Promise<boolean> {
  await ensureTables();
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 9) return false;
  if (!month) {
    await prisma.$executeRaw`DELETE FROM customer_birthdays WHERE tenant_id = ${tenantId} AND phone = ${digits}`;
    return true;
  }
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2024, month, 0)).getUTCDate()) return false;
  await prisma.$executeRaw`INSERT INTO customer_birthdays (tenant_id, phone, month, day) VALUES (${tenantId}, ${digits}, ${month}, ${day}) ON CONFLICT (tenant_id, phone) DO UPDATE SET month = ${month}, day = ${day}`;
  return true;
}

/** Pure: fills {name} {favorite} {percent} {code} {date} {from} {to}. */
export function renderCareText(template: string, values: Partial<Record<"name" | "favorite" | "percent" | "code" | "date" | "from" | "to", string>>): string {
  return template.replace(/\{\s*(name|favorite|percent|code|date|from|to)\s*\}/g, (_, key: "name") => values[key] || (key === "name" ? "عميلنا" : (key as string) === "favorite" ? "طلبك المفضل" : ""));
}

const MARKETING = new Set(["winback", "birthday", "quiet"]);

async function claim(tenantId: string, kind: string, phone: string, ref: string, now: Date): Promise<boolean> {
  const changed = await prisma.$executeRaw`INSERT INTO customer_care_sends (tenant_id, kind, phone, ref, ok, created_at) VALUES (${tenantId}, ${kind}, ${phone}, ${ref}, 0, ${now.toISOString()}) ON CONFLICT (tenant_id, kind, phone, ref) DO NOTHING`;
  return Number(changed) > 0;
}

async function windowOpen(tenantId: string, phone: string) {
  const { isWhatsAppReplyWindowExpired } = await import("./whatsapp-send");
  return !(await isWhatsAppReplyWindowExpired(whatsappThreadIds(tenantId, phone).conversationId, true));
}

/** One message to one number: text inside the 24h window, else the merchant's template. Never throws. */
export async function deliverCare(tenantId: string, phone: string, message: string, settings: CareSettings): Promise<boolean> {
  try {
    const { sendWhatsAppTextMessage } = await import("./whatsapp-send");
    const { conversationId } = whatsappThreadIds(tenantId, phone);
    if (await windowOpen(tenantId, phone)) {
      return Boolean((await sendWhatsAppTextMessage({ tenantId, conversationId, to: phone, text: message, author: "الرد الآلي" })).ok);
    }
    if (!settings.templateName) return false;
    const { sendWhatsAppTemplate } = await import("./campaign-engine");
    const { templateVariable } = await import("./store-engine");
    return Boolean((await sendWhatsAppTemplate(tenantId, phone, settings.templateName, "ar", "", "", false, "", [templateVariable(message)])).ok);
  } catch (error) {
    console.error("Customer care message failed", { tenantId, error });
    return false;
  }
}

async function optedOut(tenantId: string, phone: string) {
  const { customerId } = whatsappThreadIds(tenantId, phone);
  return Boolean(await prisma.customer.findFirst({ where: { id: customerId, tenantId, marketingOptOut: 1 }, select: { id: true } }));
}

const riyadh = (now: Date) => new Date(now.getTime() + 3 * 3_600_000);
const dateAfter = (days: number, now: Date) => riyadh(new Date(now.getTime() + days * 86_400_000)).toISOString().slice(0, 10);
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = (prefix: string) => `${prefix}-${Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;

type Offer = { percent: number; until: string; from?: string; codeUntil?: string; maxUses?: number; prefix: string };

/**
 * Claims the (kind, customer, ref) once, makes the personal code if there is one, sends, and records the outcome.
 * Returns true when the message left.
 */
async function sendOnce(tenantId: string, settings: CareSettings, kind: string, phone: string, ref: string, build: (code: string) => string, now: Date, offer?: Offer): Promise<boolean> {
  if (MARKETING.has(kind) && (await optedOut(tenantId, phone))) return false;
  // Nothing is used up (no claim, no code) for a customer no message can reach yet: it goes once a template is chosen.
  if (!settings.templateName && !(await windowOpen(tenantId, phone))) return false;
  if (!(await claim(tenantId, kind, phone, ref, now))) return false;
  let code = "";
  if (offer) {
    for (let attempt = 0; attempt < 5 && !code; attempt += 1) {
      const candidate = newCode(offer.prefix);
      const created = await createDiscount(tenantId, { code: candidate, kind: "percent", value: offer.percent, maxUses: offer.maxUses ?? 1, expiresAt: offer.until });
      if (created.ok) code = candidate;
    }
    if (!code) return false;
    await prisma.$executeRaw`UPDATE customer_care_sends SET code = ${code}, code_from = ${offer.from ?? ""}, code_until = ${offer.codeUntil ?? ""} WHERE tenant_id = ${tenantId} AND kind = ${kind} AND phone = ${phone} AND ref = ${ref}`;
  }
  const ok = await deliverCare(tenantId, phone, build(code), settings);
  await prisma.$executeRaw`UPDATE customer_care_sends SET ok = ${ok ? 1 : 0} WHERE tenant_id = ${tenantId} AND kind = ${kind} AND phone = ${phone} AND ref = ${ref}`;
  return ok;
}

/** Why a care code cannot be used by this customer right now, or "" (codes of other features are not ours to judge). */
export async function careCodeProblem(tenantId: string, code: string, phone: string, now = new Date()): Promise<string> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ phone: string; code_from: string; code_until: string }>>`SELECT phone, code_from, code_until FROM customer_care_sends WHERE tenant_id = ${tenantId} AND code = ${code} LIMIT 1`;
  const row = rows[0];
  if (!row) return "";
  if (row.phone.slice(-9) !== phone.replace(/\D/g, "").slice(-9)) return "هذا الكود خاص بعميل آخر";
  const at = now.toISOString();
  if ((row.code_from && at < row.code_from) || (row.code_until && at > row.code_until)) return "هذا العرض لساعات محددة وليس متاحًا الآن";
  return "";
}

/** After an order is paid or fulfilled: the welcome on the first, the tier message on reaching silver or gold. */
export async function onOrderCompleted(tenantId: string, phone: string, now = new Date()): Promise<void> {
  try {
    const digits = phone.replace(/\D/g, "").replace(/^00/, "");
    if (digits.length < 9) return;
    const settings = await getCareSettings(tenantId);
    if (!settings.welcome.enabled && !settings.tiers.enabled) return;
    if (await catalogExtraBlockedMessage(tenantId, "loyalty")) return;
    const { customers } = await customerInsights(tenantId, settings, now);
    const customer = customers.find((item) => item.phone === digits);
    if (!customer) return;
    if (settings.welcome.enabled && customer.orders === 1) {
      await sendOnce(tenantId, settings, "welcome", digits, "first", () => renderCareText(settings.welcome.text, { name: customer.name }), now);
    }
    const tier = customer.orders === settings.tiers.goldOrders ? "gold" : customer.orders === settings.tiers.silverOrders ? "silver" : null;
    if (settings.tiers.enabled && tier) {
      const percent = tier === "gold" ? settings.tiers.goldPercent : settings.tiers.silverPercent;
      const until = dateAfter(30, now);
      await sendOnce(tenantId, settings, "tier", digits, tier, (code) => `مبروك ${customer.name || "عميلنا"}! وصلت إلى المستوى ${tier === "gold" ? "الذهبي" : "الفضي"} 🎉 لك خصم ${percent}% بالكود ${code} (صالح حتى ${until}).`, now, { percent, until, prefix: tier === "gold" ? "GOLD" : "SILVER" });
    }
  } catch (error) {
    console.error("Customer care after order failed", { tenantId, error });
  }
}

const RATING_HINT = "رد برقم من 1 إلى 5";

/** Asks "rate your order 1-5" for completed orders that are old enough and recent enough. */
async function askRatings(tenantId: string, settings: CareSettings, now: Date): Promise<number> {
  const newest = new Date(now.getTime() - settings.rating.afterMinutes * 60_000).toISOString();
  const oldest = [new Date(now.getTime() - 24 * 3_600_000).toISOString(), settings.rating.enabledAt].sort()[1];
  const orders = await prisma.catalogOrder.findMany({ where: { tenantId, status: { in: ["paid", "fulfilled"] }, createdAt: { gte: oldest, lte: newest } }, take: 500, orderBy: { createdAt: "asc" } });
  let asked = 0;
  for (const order of orders) {
    if (asked >= 30) break;
    const phone = order.customerPhone.replace(/\D/g, "");
    if (phone.length < 9) continue;
    const { conversationId } = whatsappThreadIds(tenantId, phone);
    const changed = await prisma.$executeRaw`INSERT INTO order_ratings (order_id, tenant_id, conversation_id, phone, asked_at) VALUES (${order.id}, ${tenantId}, ${conversationId}, ${phone}, ${now.toISOString()}) ON CONFLICT (order_id) DO NOTHING`;
    if (!Number(changed)) continue;
    if (await deliverCare(tenantId, phone, `كيف كانت تجربتك مع طلبك يا ${order.customerName || "عميلنا"}؟ ${RATING_HINT} (5 ممتاز).`, settings)) asked += 1;
  }
  return asked;
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** A reply of 1 to 5 to a pending order rating: saved, then Google for the happy and an alert for the unhappy. */
export async function handleOrderRatingReply(input: { tenantId: string; conversationId: string; phone: string; text: string }, now = new Date()): Promise<boolean> {
  const value = input.text.trim().replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)));
  if (!/^[1-5]$/.test(value)) return false;
  await ensureTables();
  const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const rows = await prisma.$queryRaw<Array<{ order_id: string; asked_at: string }>>`SELECT order_id, asked_at FROM order_ratings WHERE tenant_id = ${input.tenantId} AND conversation_id = ${input.conversationId} AND rating = 0 AND asked_at >= ${since} ORDER BY asked_at DESC LIMIT 1`;
  if (!rows[0]) return false;
  // If something else was asked since (a quantity, a menu number), the digit answers that, not the rating.
  const later = await prisma.message.findFirst({ where: { conversationId: input.conversationId, direction: "out", createdAt: { gt: rows[0].asked_at } }, orderBy: { createdAt: "desc" }, select: { text: true } });
  if (later && !later.text.includes(RATING_HINT)) return false;
  const rating = Number(value);
  await prisma.$executeRaw`UPDATE order_ratings SET rating = ${rating}, rated_at = ${now.toISOString()} WHERE order_id = ${rows[0].order_id}`;
  const settings = await getCareSettings(input.tenantId);
  const reply = rating >= 4
    ? `شكرًا لتقييمك 🤍${settings.rating.googleUrl ? ` يسعدنا رأيك على قوقل أيضًا:\n${settings.rating.googleUrl}` : ""}`
    : "نعتذر أن التجربة ما كانت كما تحب. وصل ملاحظتك للمسؤول وبيتواصل معك.";
  await deliverCare(input.tenantId, input.phone.replace(/\D/g, ""), reply, settings);
  if (rating <= 2) {
    const { notifyTenant } = await import("./push-notifications");
    await notifyTenant(input.tenantId, { title: `تقييم ${rating} من 5`, body: `عميل غير راضٍ عن طلبه: ${input.phone}`, url: "/dashboard?view=inbox", tag: `rating-${rows[0].order_id}` }).catch(() => null);
  }
  return true;
}

export async function ratingSummary(tenantId: string): Promise<{ count: number; average: number; low: number }> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ rating: number | bigint }>>`SELECT rating FROM order_ratings WHERE tenant_id = ${tenantId} AND rating > 0`;
  const values = rows.map((row) => Number(row.rating));
  return { count: values.length, average: values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : 0, low: values.filter((v) => v <= 2).length };
}

/** What the win-back messages brought back: customers who ordered within 30 days of one, and what they spent. */
export async function winbackReport(tenantId: string, orders: InsightOrder[]): Promise<{ sent: number; returned: number; revenue: number }> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ phone: string; created_at: string }>>`SELECT phone, created_at FROM customer_care_sends WHERE tenant_id = ${tenantId} AND kind = 'winback' AND ok = 1`;
  const ordersByPhone = new Map<string, InsightOrder[]>();
  for (const order of orders) {
    const phone = order.phone.replace(/\D/g, "");
    const list = ordersByPhone.get(phone);
    if (list) list.push(order);
    else ordersByPhone.set(phone, [order]);
  }
  const back = new Set<string>();
  const counted = new Set<InsightOrder>();
  for (const row of rows) {
    const until = new Date(Date.parse(row.created_at) + 30 * 86_400_000).toISOString();
    for (const order of ordersByPhone.get(row.phone) ?? []) {
      if (order.at <= row.created_at || order.at > until) continue;
      back.add(row.phone);
      counted.add(order);
    }
  }
  return { sent: rows.length, returned: back.size, revenue: Math.round([...counted].reduce((sum, order) => sum + order.total, 0) * 100) / 100 };
}

async function sendWeekly(tenantId: string, settings: CareSettings, orders: InsightOrder[], now: Date): Promise<boolean> {
  const local = riyadh(now);
  if (local.getUTCDay() !== 0 || local.getUTCHours() < 9) return false;
  const day = local.toISOString().slice(0, 10);
  if (!(await claim(tenantId, "weekly", "owner", day, now))) return false;
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const week = orders.filter((order) => order.at >= since);
  const sales = Math.round(week.reduce((sum, order) => sum + order.total, 0) * 100) / 100;
  const fresh = new Set(week.filter((order) => !orders.some((other) => other.phone === order.phone && other.at < since)).map((order) => order.phone)).size;
  const body = `ملخص أسبوعك: المبيعات ${sales} ر.س، ${week.length} طلب، ${fresh} عميل جديد.`;
  const { notifyTenant } = await import("./push-notifications");
  await notifyTenant(tenantId, { title: "ملخص الأسبوع", body, url: "/dashboard?view=catalog" }).catch(() => null);
  if (settings.weekly.ownerPhone) await deliverCare(tenantId, settings.weekly.ownerPhone, body, settings);
  await prisma.$executeRaw`UPDATE customer_care_sends SET ok = 1 WHERE tenant_id = ${tenantId} AND kind = 'weekly' AND phone = 'owner' AND ref = ${day}`;
  return true;
}

const MAX_PER_RUN = 40;

/** One workspace's due messages. Marketing ones only between 10:00 and 22:00 Saudi time. */
export async function runCustomerCareFor(tenantId: string, now = new Date()): Promise<number> {
  const settings = await getCareSettings(tenantId);
  let sent = 0;
  if (settings.rating.enabled) sent += await askRatings(tenantId, settings, now);
  if (!settings.winback.enabled && !settings.birthday.enabled && !settings.quiet.enabled && !settings.weekly.enabled) return sent;
  const { orders, customers } = await customerInsights(tenantId, settings, now);
  if (settings.weekly.enabled && (await sendWeekly(tenantId, settings, orders, now))) sent += 1;
  const local = riyadh(now);
  const hour = local.getUTCHours();
  if (hour < 10 || hour >= 22) return sent;
  const today = local.toISOString().slice(0, 10);
  const recently = async (kind: string, phone: string, days: number) => {
    const since = new Date(now.getTime() - days * 86_400_000).toISOString();
    const rows = await prisma.$queryRaw<Array<{ ref: string }>>`SELECT ref FROM customer_care_sends WHERE tenant_id = ${tenantId} AND kind = ${kind} AND phone = ${phone} AND created_at >= ${since} LIMIT 1`;
    return rows.length > 0;
  };
  const birthdays = settings.birthday.enabled ? await listBirthdays(tenantId) : new Map<string, { month: number; day: number }>();
  for (const [phone, date] of birthdays) {
    if (sent >= MAX_PER_RUN) return sent;
    if (date.month !== local.getUTCMonth() + 1 || date.day !== local.getUTCDate()) continue;
    const name = customers.find((item) => item.phone === phone)?.name ?? "";
    const until = dateAfter(settings.birthday.validDays, now);
    if (await sendOnce(tenantId, settings, "birthday", phone, String(local.getUTCFullYear()), (code) => renderCareText(settings.birthday.text, { name, percent: String(settings.birthday.percent), code, date: until }), now, { percent: settings.birthday.percent, until, prefix: "BDAY" })) sent += 1;
  }
  if (settings.winback.enabled) {
    const until = dateAfter(settings.winback.validDays, now);
    for (const customer of customers.filter((item: CustomerInsight) => item.segment === "declining" || item.segment === "stopped")) {
      if (sent >= MAX_PER_RUN) return sent;
      if (await recently("winback", customer.phone, 60)) continue;
      if (await sendOnce(tenantId, settings, "winback", customer.phone, today, (code) => renderCareText(settings.winback.text, { name: customer.name, favorite: customer.favorite, percent: String(settings.winback.percent), code, date: until }), now, { percent: settings.winback.percent, until, prefix: "BACK" })) sent += 1;
    }
  }
  const time = local.toISOString().slice(11, 16);
  if (settings.quiet.enabled && time >= settings.quiet.from && time < settings.quiet.to) {
    const at = (clockTime: string) => new Date(Date.parse(`${today}T${clockTime}:00Z`) - 3 * 3_600_000).toISOString();
    for (const customer of customers.filter((item) => item.segment === "regular" || item.segment === "active")) {
      if (sent >= MAX_PER_RUN) return sent;
      if (await recently("quiet", customer.phone, 14)) continue;
      if (await sendOnce(tenantId, settings, "quiet", customer.phone, today, (code) => renderCareText(settings.quiet.text, { name: customer.name, percent: String(settings.quiet.percent), code, from: settings.quiet.from, to: settings.quiet.to }), now, { percent: settings.quiet.percent, until: today, from: at(settings.quiet.from), codeUntil: at(settings.quiet.to), prefix: "HAPPY" })) sent += 1;
    }
  }
  return sent;
}

/** Called by the frequent cron: every workspace that saved customer-care settings. */
export async function runCustomerCare(now = new Date()): Promise<{ sent: number }> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ tenant_id: string }>>`SELECT tenant_id FROM customer_care_settings LIMIT 500`;
  let sent = 0;
  for (const { tenant_id: tenantId } of rows) {
    try {
      if (await catalogExtraBlockedMessage(tenantId, "loyalty")) continue;
      sent += await runCustomerCareFor(tenantId, now);
    } catch (error) {
      console.error("Customer care failed", { tenantId, error });
    }
  }
  return { sent };
}
