import { createHash, randomUUID } from "crypto";
import { sendBotText } from "./bot-engine";
import { sendWhatsAppTemplate } from "./campaign-engine";
import { prisma } from "./prisma";
import { INTENT_NOTE_LABEL, INTENT_TAGS, detectOrderIntent, type OrderIntent } from "./order-intent";
import { formatMessageTime } from "./time";
import { fetchSallaOrder, findSallaOrderByReference, listSallaStatuses, sallaOrdersForCustomer, parseSallaWebhook, type SallaMessage, type StoreCart, type StoreEvent, type StoreOrder, sallaOrderTrackingUrl } from "./salla";
import { isWhatsAppReplyWindowExpired, sendWhatsAppTextMessage } from "./whatsapp-send";
import { whatsappThreadIds } from "./whatsapp-inbox";
import { createZidCoupon, fetchZidCart, fetchZidOrder, findZidOrderByReference, parseZidWebhook, uniqueCouponCode } from "./zid";
import { findShopifyOrderByReference, parseShopifyWebhook } from "./shopify";
import { disconnectStore, disconnectMerchant, findTenantByMerchant, readStoreTokens } from "./store-connections";
import { STORES, getStoreSettings, type OrderEvent, type StatusGroup, type StoreKey, type StoreSettings } from "./store-settings";

/**
 * The store engine: what happens when a store tells us something (order created / status changed /
 * cart abandoned) and when a customer asks about their order in a conversation.
 *
 * Template variables are positional, in this fixed order (documented on the settings screen):
 *   order messages : {{1}} customer name, {{2}} order number, {{3}} status, {{4}} tracking link ("-" when none)
 *   cart reminders : {{1}} customer name, {{2}} cart total, {{3}} link to finish the order, {{4}} discount code ("" when none)
 */

const RIYADH_OFFSET_MINUTES = 3 * 60;

let ready: Promise<void> | null = null;
function ensureTables() {
  ready ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS store_event_log (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      store TEXT NOT NULL,
      kind TEXT NOT NULL,
      ref TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      ok INTEGER NOT NULL DEFAULT 0,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS store_order_verification (
      conversation_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      reference TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS store_cart_reminders (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      store TEXT NOT NULL,
      cart_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      total REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'SAR',
      url TEXT NOT NULL DEFAULT '',
      step INTEGER NOT NULL DEFAULT 0,
      next_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

// ---------- pure helpers ----------

/** Store status (Salla slug or label) -> the group the customer-facing texts are written for. */
export function orderStatusGroup(slug: string, label = ""): StatusGroup {
  const key = `${slug} ${label}`.toLowerCase();
  if (/cancel|ملغ|restor|مسترج/.test(key)) return "cancelled";
  // Zid's "indelivery" (on its way) contains "deliver" and must not read as delivered.
  if (/in_?delivery|shipp|delivering|out_for|جاري التوصيل|تم الشحن|قيد التوصيل/.test(key)) return "shipped";
  // Salla's "تم التنفيذ" (slug "completed") comes BEFORE "جاري التوصيل": the order is prepared, not delivered, so it must not use up the delivered message.
  if (/تم التنفيذ/.test(label)) return "other";
  if (/deliver|complet|تم التسليم|مكتمل|تم التوصيل/.test(key) && !/delivering|جاري/.test(key)) return "delivered";
  if (/in_progress|processing|prepar|قيد التنفيذ|قيد التجهيز|جاري التجهيز/.test(key)) return "processing";
  if (/under_review|review|pending|قيد المراجعة|بانتظار/.test(key)) return "review";
  return "other";
}

const NOTIFICATION_FOR_GROUP: Partial<Record<StatusGroup, OrderEvent>> = {
  processing: "processing",
  shipped: "shipped",
  delivered: "delivered",
  cancelled: "cancelled"
};

export function renderOrderText(template: string, order: StoreOrder): string {
  const values: Record<string, string> = {
    order: order.reference,
    status: order.statusLabel || order.statusSlug,
    name: order.customerName,
    company: order.shippingCompany ? `\nشركة الشحن: ${order.shippingCompany}` : "",
    tracking: order.trackingNumber ? `\nرقم التتبع: ${order.trackingNumber}` : "",
    link: order.trackingUrl ? `\nتتبع الشحنة: ${order.trackingUrl}` : order.orderUrl ? `\nتفاصيل الطلب: ${order.orderUrl}` : ""
  };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, key: string) => values[key] ?? "").trim();
}

/** Last 9 digits: enough to tell 05xxxxxxxx / 5xxxxxxxx / 9665xxxxxxxx apart from other people's numbers. */
export function samePhone(a: string, b: string): boolean {
  const left = a.replace(/\D/g, "").slice(-9);
  const right = b.replace(/\D/g, "").slice(-9);
  return left.length === 9 && left === right;
}

const TRACK_WORDS = /(وين\s*(طلب|شحن)|طلبي|شحنتي|شحنتك|تتبع|حالة\s*(ال)?طلب|رقم\s*(ال)?طلب|رقم\s*(ال)?شحن|order\s*status|track|where\s*is\s*my)/i;

/** The order number in the message, when it is plausibly one (4-12 digits, not a phone number). */
export function extractOrderReference(text: string): string {
  const arabicDigits = text.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  const matches = [...arabicDigits.matchAll(/(?<![\d+])(\d{4,12})(?!\d)/g)].map((match) => match[1]);
  return matches.find((digits) => !/^(05\d{8}|5\d{8}|9665\d{8})$/.test(digits)) ?? "";
}

export function looksLikeOrderQuestion(text: string): boolean {
  return TRACK_WORDS.test(text);
}

/** Quiet hours in Riyadh time: when `now` falls inside, the moment the window ends (else null). */
export function quietHoursEnd(now: Date, quiet: { enabled: boolean; start: string; end: string }): Date | null {
  if (!quiet.enabled) return null;
  const local = new Date(now.getTime() + RIYADH_OFFSET_MINUTES * 60_000);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
  const start = toMinutes(quiet.start);
  const end = toMinutes(quiet.end);
  if (start === end) return null;
  const inside = start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
  if (!inside) return null;
  let wait = end - minutes;
  if (wait <= 0) wait += 24 * 60;
  return new Date(now.getTime() + wait * 60_000 - local.getUTCSeconds() * 1000);
}

// ---------- sending ----------

async function logEvent(tenantId: string, store: StoreKey, kind: string, ref: string, phone: string, ok: boolean, detail = ""): Promise<void> {
  await ensureTables();
  const id = `sev-${createHash("sha1").update(`${tenantId}:${store}:${kind}:${ref}:${Date.now()}:${Math.random()}`).digest("hex").slice(0, 24)}`;
  await prisma.$executeRaw`INSERT INTO store_event_log (id, tenant_id, store, kind, ref, phone, ok, detail, created_at) VALUES (${id}, ${tenantId}, ${store}, ${kind}, ${ref}, ${phone}, ${ok ? 1 : 0}, ${detail.slice(0, 300)}, ${new Date().toISOString()})`;
}

/** A successful send with this ref exists; with `withinMs`, only one that recent counts. */
async function alreadyDone(tenantId: string, store: StoreKey, kind: string, ref: string, withinMs?: number): Promise<boolean> {
  await ensureTables();
  const since = withinMs ? new Date(Date.now() - withinMs).toISOString() : "";
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM store_event_log WHERE tenant_id = ${tenantId} AND store = ${store} AND kind = ${kind} AND ref = ${ref} AND ok = 1 AND created_at >= ${since} LIMIT 1`;
  return rows.length > 0;
}

async function sentToday(tenantId: string, store: StoreKey): Promise<number> {
  await ensureTables();
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const rows = await prisma.$queryRaw<Array<{ n: number | bigint }>>`SELECT COUNT(*) AS n FROM store_event_log WHERE tenant_id = ${tenantId} AND store = ${store} AND ok = 1 AND kind IN ('notify', 'cart') AND created_at >= ${since}`;
  return Number(rows[0]?.n ?? 0);
}

async function optedOutOfMarketing(tenantId: string, phone: string): Promise<boolean> {
  const customer = await prisma.customer.findFirst({ where: { tenantId, phone }, select: { marketingOptOut: true } });
  return customer?.marketingOptOut === 1;
}

async function sendOrderNotification(tenantId: string, store: StoreKey, event: OrderEvent, order: StoreOrder, settings: StoreSettings): Promise<string> {
  const item = settings.orderNotifications[event];
  if (!item.enabled || !item.template) return "off";
  if (!order.customerPhone) return "no-phone";
  const ref = `${order.id}:${event}`;
  if (await alreadyDone(tenantId, store, "notify", ref)) return "duplicate";
  if (settings.dailyCap > 0 && (await sentToday(tenantId, store)) >= settings.dailyCap) return "daily-cap";
  const result = await sendWhatsAppTemplate(tenantId, order.customerPhone, item.template, "ar", order.customerName, "", false, "", [order.customerName || "عميلنا", order.reference, order.statusLabel || order.statusSlug, order.trackingUrl || order.orderUrl || "-"]);
  await logEvent(tenantId, store, "notify", ref, order.customerPhone, result.ok, result.ok ? "" : result.error);
  return result.ok ? "sent" : "failed";
}

async function scheduleCartReminders(tenantId: string, store: StoreKey, cart: StoreCart, settings: StoreSettings): Promise<string> {
  const rules = settings.abandonedCart;
  if (!rules.enabled) return "off";
  if (!cart.customerPhone) return "no-phone";
  if (cart.total < rules.minCartValue) return "below-minimum";
  await ensureTables();
  const existing = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM store_cart_reminders WHERE tenant_id = ${tenantId} AND store = ${store} AND cart_id = ${cart.id} LIMIT 1`;
  if (existing.length) return "duplicate";
  const now = new Date();
  const nextAt = new Date(now.getTime() + rules.delayMinutes * 60_000).toISOString();
  const id = `scr-${createHash("sha1").update(`${tenantId}:${store}:${cart.id}`).digest("hex").slice(0, 24)}`;
  await prisma.$executeRaw`INSERT INTO store_cart_reminders (id, tenant_id, store, cart_id, phone, name, total, currency, url, step, next_at, status, created_at, updated_at) VALUES (${id}, ${tenantId}, ${store}, ${cart.id}, ${cart.customerPhone}, ${cart.customerName}, ${cart.total}, ${cart.currency}, ${cart.url}, 0, ${nextAt}, 'pending', ${now.toISOString()}, ${now.toISOString()})`;
  return "scheduled";
}

/** A new order from this phone ends any open cart reminders: they already bought. */
async function cancelCartReminders(tenantId: string, store: StoreKey, phone: string): Promise<void> {
  if (!phone) return;
  await ensureTables();
  await prisma.$executeRaw`UPDATE store_cart_reminders SET status = 'cancelled', updated_at = ${new Date().toISOString()} WHERE tenant_id = ${tenantId} AND store = ${store} AND phone = ${phone} AND status = 'pending'`;
}

async function orderedRecently(tenantId: string, store: StoreKey, phone: string, days: number): Promise<boolean> {
  if (days <= 0) return false;
  await ensureTables();
  const since = new Date(Date.now() - days * 24 * 3600_000).toISOString();
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM store_event_log WHERE tenant_id = ${tenantId} AND store = ${store} AND kind = 'order' AND phone = ${phone} AND created_at >= ${since} LIMIT 1`;
  return rows.length > 0;
}

const MARKETING_KINDS = new Set(["customer.cart.abandoned", "marketing.campaign.broadcast", "customer.repurchase.reminder"]);

/** WhatsApp refuses new lines, tabs and long runs of spaces inside a template variable. */
export function templateVariable(content: string): string {
  return content.replace(/\s*[\r\n\t]+\s*/g, " - ").replace(/ {2,}/g, " ").trim().slice(0, 1000);
}

/** Salla's own message of this family reached the workspace lately, so Linkly's copy of it would be a second one. */
async function sallaAlreadySends(tenantId: string, family: "order" | "cart", settings: StoreSettings): Promise<boolean> {
  if (!settings.sallaMessages.enabled) return false;
  await ensureTables();
  const since = new Date(Date.now() - 30 * 24 * 3600_000).toISOString();
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM store_event_log WHERE tenant_id = ${tenantId} AND store = 'salla' AND kind = ${`salla-${family}`} AND ok = 1 AND created_at >= ${since} LIMIT 1`;
  return rows.length > 0;
}

/** Salla's status texts have no tracking-link field, so an order message gets the shipment's link added to it. */
async function withTrackingLink(tenantId: string, message: SallaMessage): Promise<string> {
  const [type, id] = message.entity.split(":");
  if (type !== "order" || !message.kind.startsWith("order.")) return message.content;
  try {
    const url = await sallaOrderTrackingUrl(tenantId, id);
    return url && !message.content.includes(url) ? `${message.content}\nتتبع شحنتك: ${url}` : message.content;
  } catch (error) {
    console.error("Salla tracking link lookup failed", error);
    return message.content;
  }
}

/**
 * Salla repeats a webhook it thinks failed within minutes, so the same text to the same number inside this window is that
 * repeat. Later, the same text is a new message: the merchant set the same status again (or Salla's status text has no
 * order number), and the customer must get it, not have it dropped as a "duplicate" of a message from days ago.
 */
export const SALLA_REPEAT_WINDOW_MS = 30 * 60_000;

/** Delivers one message Salla composed: as text while the customer's 24h window is open, else inside the chosen template. */
async function sendSallaMessage(tenantId: string, message: SallaMessage, settings: StoreSettings): Promise<string> {
  if (!settings.sallaMessages.enabled) return "off";
  const family = message.kind === "customer.cart.abandoned" ? "cart" : message.kind.startsWith("order.") ? "order" : "message";
  const results: string[] = [];
  for (const phone of message.phones) {
    const ref = createHash("sha1").update(`${message.kind}:${message.entity}:${message.content}:${phone}`).digest("hex").slice(0, 32);
    if (await alreadyDone(tenantId, "salla", `salla-${family}`, ref, SALLA_REPEAT_WINDOW_MS)) { results.push("duplicate"); continue; }
    if (MARKETING_KINDS.has(message.kind) && (await optedOutOfMarketing(tenantId, phone))) { results.push("opted-out"); continue; }
    const { conversationId } = whatsappThreadIds(tenantId, phone);
    const content = await withTrackingLink(tenantId, message);
    let result: { ok: boolean; error?: unknown };
    if (!(await isWhatsAppReplyWindowExpired(conversationId, true))) {
      result = await sendWhatsAppTextMessage({ tenantId, conversationId, to: phone, text: content, author: "سلة" });
    } else if (message.kind.startsWith("auth.")) {
      // A one-time code needs Meta's authentication templates, which an ordinary template cannot replace.
      result = { ok: false, error: "رمز التحقق يحتاج قالب مصادقة من ميتا" };
    } else if (!settings.sallaMessages.template) {
      result = { ok: false, error: "ما اخترت قالب لرسائل سلة خارج نافذة 24 ساعة" };
    } else {
      result = await sendWhatsAppTemplate(tenantId, phone, settings.sallaMessages.template, "ar", "", "", false, "", [templateVariable(content)]);
    }
    await logEvent(tenantId, "salla", `salla-${family}`, ref, phone, result.ok, result.ok ? "" : String(result.error ?? "failed"));
    results.push(result.ok ? "sent" : "failed");
  }
  return results.includes("sent") ? "sent" : results[0] ?? "no-phone";
}

/** Pure: what the customer reads when the store's team changes the order's status from Linkly. */
export function statusChangeText(order: StoreOrder): string {
  return `أصبحت حالة طلبك رقم ${order.reference}: ${order.statusLabel || order.statusSlug}`;
}

/**
 * The team changed a Salla order's status from Linkly (through Salla's API). Salla sends the customer no message for a
 * change an app makes, and sends Linkly no status event either, so without this the customer hears nothing. Linkly tells
 * them itself: with this status's "Order notifications" template when one is set, else the way Salla's own messages go
 * (plain text inside WhatsApp's 24 hours, the Salla messages template after). Never throws.
 */
export type StatusMessageOutcome = { result: string; reason: string };

/** Pure: why the customer got no message, in words the store's team can act on ("" when they did). */
export function statusMessageReason(result: string, failure = ""): string {
  if (result === "sent" || result === "duplicate") return "";
  if (result === "no-order") return "تعذر قراءة الطلب من سلة.";
  if (result === "no-phone") return "الطلب ليس فيه رقم جوال للعميل.";
  if (result === "off") return "رسائل سلة متوقفة في إعدادات المتجر في Linkly.";
  if (result === "daily-cap") return "وصل المتجر للحد اليومي للرسائل.";
  if (result === "failed") return failure ? `رفض واتساب الإرسال: ${failure}` : "رفض واتساب الإرسال.";
  return "حدث خطأ أثناء الإرسال.";
}

/** The error of the newest failed send of this kind, for telling the team why. */
async function lastFailure(tenantId: string, kind: string): Promise<string> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ detail: string }>>`SELECT detail FROM store_event_log WHERE tenant_id = ${tenantId} AND store = 'salla' AND kind = ${kind} AND ok = 0 ORDER BY created_at DESC LIMIT 1`;
  return rows[0]?.detail ?? "";
}

/**
 * The team changed a Salla order's status from Linkly (through Salla's API). Salla sends the customer no message for a
 * change an app makes, and sends Linkly no status event either, so without this the customer hears nothing. Linkly tells
 * them itself: with this status's "Order notifications" template when one is set, else the way Salla's own messages go
 * (plain text inside WhatsApp's 24 hours, the Salla messages template after). Never throws.
 */
export async function notifyStatusChangedFromLinkly(tenantId: string, orderId: string, slug: string): Promise<StatusMessageOutcome> {
  const outcome = (result: string, failure = ""): StatusMessageOutcome => ({ result, reason: statusMessageReason(result, failure) });
  try {
    const fetched = await fetchSallaOrder(tenantId, orderId);
    if (!fetched) return outcome("no-order");
    if (!fetched.customerPhone) return outcome("no-phone");
    let order = fetched;
    // Salla may still answer with the status from before the change: name the one that was set.
    if (slug && order.statusSlug !== slug) {
      const label = (await listSallaStatuses(tenantId).catch(() => [])).find((status) => status.slug === slug)?.label ?? slug;
      order = { ...order, statusSlug: slug, statusLabel: label };
    }
    const { settings } = await getStoreSettings(tenantId, "salla");
    const notification = NOTIFICATION_FOR_GROUP[orderStatusGroup(order.statusSlug, order.statusLabel)];
    const own = notification ? settings.orderNotifications[notification] : null;
    if (notification && own?.enabled && own.template) {
      const result = await sendOrderNotification(tenantId, "salla", notification, order, settings);
      return outcome(result, result === "failed" ? await lastFailure(tenantId, "notify") : "");
    }
    const result = await sendSallaMessage(tenantId, { phones: [order.customerPhone], content: statusChangeText(order), kind: "order.status.updated", entity: `order:${order.id}` }, settings);
    return outcome(result, result === "failed" ? await lastFailure(tenantId, "salla-order") : "");
  } catch (error) {
    console.error("Status change message failed", error);
    return outcome("error");
  }
}

export type WebhookOutcome = { handled: boolean; status: number; detail?: string };

/** Applies one store event for a workspace. Never throws. */
export async function applyStoreEvent(tenantId: string, store: StoreKey, event: StoreEvent): Promise<string> {
  try {
    const { settings } = await getStoreSettings(tenantId, store);
    if (event.type === "order.created") {
      await logEvent(tenantId, store, "order", event.order.id, event.order.customerPhone, true);
      await cancelCartReminders(tenantId, store, event.order.customerPhone);
      if (store === "salla" && (await sallaAlreadySends(tenantId, "order", settings))) return "salla-sends";
      return sendOrderNotification(tenantId, store, "created", event.order, settings);
    }
    if (event.type === "order.status.updated") {
      const group = orderStatusGroup(event.order.statusSlug, event.order.statusLabel);
      const notification = NOTIFICATION_FOR_GROUP[group];
      if (store === "salla" && (await sallaAlreadySends(tenantId, "order", settings))) return "salla-sends";
      return notification ? sendOrderNotification(tenantId, store, notification, event.order, settings) : "no-notification";
    }
    if (event.type === "abandoned.cart") {
      if (await orderedRecently(tenantId, store, event.cart.customerPhone, settings.abandonedCart.skipIfOrderedDays)) return "ordered-recently";
      if (store === "salla" && (await sallaAlreadySends(tenantId, "cart", settings))) return "salla-sends";
      return scheduleCartReminders(tenantId, store, event.cart, settings);
    }
    if (event.type === "communication.whatsapp") return sendSallaMessage(tenantId, event.message, settings);
    return "ignored";
  } catch (error) {
    console.error("Store event failed", error);
    return "error";
  }
}

/** Workspaces that have a cart reminder due now (what the cron should visit). */
export async function tenantsWithDueCartReminders(limit = 50): Promise<string[]> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ tenant_id: string }>>`SELECT DISTINCT tenant_id FROM store_cart_reminders WHERE status = 'pending' AND next_at <= ${new Date().toISOString()} LIMIT ${limit}`;
  return rows.map((row) => row.tenant_id);
}

/** Sends the due cart reminders of a workspace (called from the cron). Returns how many went out. */
export async function processStoreCartReminders(tenantId: string, limit = 25): Promise<number> {
  await ensureTables();
  const due = await prisma.$queryRaw<Array<{ id: string; store: string; cart_id: string; phone: string; name: string; total: number; url: string; step: number }>>`SELECT id, store, cart_id, phone, name, total, url, step FROM store_cart_reminders WHERE tenant_id = ${tenantId} AND status = 'pending' AND next_at <= ${new Date().toISOString()} ORDER BY next_at ASC LIMIT ${limit}`;
  let sent = 0;
  for (const row of due) {
    const store = row.store as StoreKey;
    const stamp = new Date().toISOString();
    const finish = async (status: string) => {
      await prisma.$executeRaw`UPDATE store_cart_reminders SET status = ${status}, updated_at = ${stamp} WHERE id = ${row.id}`;
    };
    try {
      const { settings } = await getStoreSettings(tenantId, store);
      const rules = settings.abandonedCart;
      if (!rules.enabled) { await finish("cancelled"); continue; }
      if (await orderedRecently(tenantId, store, row.phone, 1)) { await finish("cancelled"); continue; }
      if (await optedOutOfMarketing(tenantId, row.phone)) { await finish("cancelled"); continue; }
      const quietEnd = quietHoursEnd(new Date(), rules.quietHours);
      if (quietEnd) {
        await prisma.$executeRaw`UPDATE store_cart_reminders SET next_at = ${quietEnd.toISOString()}, updated_at = ${stamp} WHERE id = ${row.id}`;
        continue;
      }
      if (settings.dailyCap > 0 && (await sentToday(tenantId, store)) >= settings.dailyCap) continue;
      const template = rules.templates[row.step];
      if (!template) { await finish("done"); continue; }
      const isLast = row.step + 1 >= rules.maxReminders;
      let discount = isLast ? rules.discountCode : "";
      // A fresh single-use coupon for this customer replaces the shared code (Zid; the shared code stays as the fallback).
      if (isLast && store === "zid" && rules.uniqueCoupon.enabled) {
        const coupon = await createZidCoupon(tenantId, { code: uniqueCouponCode(), percent: rules.uniqueCoupon.percent, validHours: rules.uniqueCoupon.validHours });
        if (coupon) discount = coupon.code;
        else console.error("Zid unique coupon could not be created; using the shared code", tenantId);
      }
      const result = await sendWhatsAppTemplate(tenantId, row.phone, template, "ar", row.name, "", false, "", [row.name || "عميلنا", String(Math.round(row.total)), row.url || "-", discount]);
      await logEvent(tenantId, store, "cart", `${row.cart_id}:${row.step + 1}`, row.phone, result.ok, result.ok ? "" : result.error);
      if (result.ok) sent += 1;
      if (!result.ok || isLast) {
        await finish(result.ok ? "done" : "failed");
      } else {
        const nextAt = new Date(Date.now() + rules.intervalHours * 3600_000).toISOString();
        await prisma.$executeRaw`UPDATE store_cart_reminders SET step = ${row.step + 1}, next_at = ${nextAt}, updated_at = ${stamp} WHERE id = ${row.id}`;
      }
    } catch (error) {
      console.error("Cart reminder failed", error);
    }
  }
  return sent;
}

function findStoreOrderByReference(store: StoreKey, tenantId: string, reference: string): Promise<StoreOrder | null> {
  if (store === "zid") return findZidOrderByReference(tenantId, reference);
  if (store === "shopify") return findShopifyOrderByReference(tenantId, reference);
  return findSallaOrderByReference(tenantId, reference);
}

// ---------- webhook entry ----------

export async function handleSallaWebhook(body: unknown): Promise<WebhookOutcome> {
  const raw = (body && typeof body === "object" ? body : {}) as { event?: unknown; merchant?: unknown; data?: unknown };
  if (typeof raw.event === "string" && raw.event.startsWith("app.")) return handleSallaAppEvent(raw);
  const event = parseSallaWebhook(body);
  const tenantId = await findTenantByMerchant("salla", event.merchantId);
  if (!tenantId) return { handled: false, status: 202, detail: "unknown merchant" };
  const detail = await applyStoreEvent(tenantId, "salla", event);
  return { handled: true, status: 200, detail };
}

/** Salla's app lifecycle: the install's tokens, trial and subscription events, uninstall. */
async function handleSallaAppEvent(payload: { event?: unknown; merchant?: unknown; data?: unknown }): Promise<WebhookOutcome> {
  const event = String(payload.event);
  const merchantRaw = payload.merchant;
  const merchantId = typeof merchantRaw === "object" && merchantRaw ? String((merchantRaw as { id?: unknown }).id ?? "") : String(merchantRaw ?? "");
  const data = (payload.data && typeof payload.data === "object" ? payload.data : {}) as Record<string, unknown>;
  if (!merchantId) return { handled: false, status: 200, detail: "no merchant" };

  if (event === "app.store.authorize") {
    const { installFromSalla, sallaExpiryIso } = await import("./salla-install");
    const accessToken = String(data.access_token ?? "");
    if (!accessToken) return { handled: false, status: 200, detail: "no token" };
    const outcome = await installFromSalla(merchantId, { accessToken, refreshToken: String(data.refresh_token ?? ""), expiresAt: sallaExpiryIso(data.expires) });
    // A failed install is worth Salla's retries (they arrive every few minutes); the other outcomes are final.
    return outcome === "error" ? { handled: false, status: 500, detail: "install failed" } : { handled: true, status: 200, detail: outcome };
  }

  const billing = await import("./salla-billing");
  const tenantId = (await billing.findSallaBilledTenant(merchantId)) ?? (await findTenantByMerchant("salla", merchantId, { includeDisconnected: true }));
  if (event === "app.uninstalled") await disconnectMerchant("salla", merchantId);
  if (!tenantId || !(await billing.isSallaBilled(tenantId))) {
    // Before the install finished (events can overtake it) the event waits; a store billed by Linkly itself ignores them.
    if (!tenantId) {
      await billing.queueSallaEvent(merchantId, { event, data });
      return { handled: true, status: 200, detail: "queued" };
    }
    return { handled: true, status: 200, detail: "not billed by salla" };
  }
  return { handled: true, status: 200, detail: await billing.applySallaAppEvent(tenantId, event, data) };
}

/** Shopify's orders / checkouts / uninstall events. The shop domain identifies the workspace. */
export async function handleShopifyWebhook(topic: string, shop: string, body: unknown): Promise<WebhookOutcome> {
  const tenantId = await findTenantByMerchant("shopify", shop);
  if (!tenantId) return { handled: false, status: 202, detail: "unknown shop" };
  if (topic === "app/uninstalled") {
    await disconnectStore(tenantId, "shopify");
    const { handleShopifyUninstallBilling } = await import("./shopify-billing");
    await handleShopifyUninstallBilling(tenantId);
    return { handled: true, status: 200, detail: "disconnected" };
  }
  if (topic === "app_subscriptions/update") {
    const { handleAppSubscriptionWebhook } = await import("./shopify-billing");
    return { handled: true, status: 200, detail: await handleAppSubscriptionWebhook(shop, body) };
  }
  const event = parseShopifyWebhook(topic, shop, body);
  const detail = await applyStoreEvent(tenantId, "shopify", event);
  return { handled: true, status: 200, detail };
}

/**
 * Shopify's mandatory privacy webhooks. What a workspace holds from a shop is the phone and name in its
 * event log and pending cart reminders; an erasure removes them, a data request is recorded for the
 * merchant (nothing is sent to the shopper from here).
 */
export async function handleShopifyPrivacyWebhook(topic: string, shop: string, body: unknown): Promise<WebhookOutcome> {
  const tenantId = await findTenantByMerchant("shopify", shop, { includeDisconnected: true });
  if (!tenantId) return { handled: true, status: 200, detail: "nothing held for this shop" };
  await ensureTables();
  if (topic === "shop/redact") {
    await prisma.$executeRaw`DELETE FROM store_cart_reminders WHERE tenant_id = ${tenantId} AND store = 'shopify'`;
    await prisma.$executeRaw`DELETE FROM store_event_log WHERE tenant_id = ${tenantId} AND store = 'shopify'`;
    await disconnectStore(tenantId, "shopify");
    return { handled: true, status: 200, detail: "shop erased" };
  }
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const customer = (raw.customer && typeof raw.customer === "object" ? raw.customer : {}) as Record<string, unknown>;
  const phone = typeof customer.phone === "string" ? customer.phone.replace(/\D/g, "") : "";
  if (topic === "customers/redact") {
    const tail = phone.slice(-9);
    if (tail.length === 9) {
      const pattern = `%${tail}`;
      await prisma.$executeRaw`DELETE FROM store_cart_reminders WHERE tenant_id = ${tenantId} AND store = 'shopify' AND phone LIKE ${pattern}`;
      await prisma.$executeRaw`DELETE FROM store_event_log WHERE tenant_id = ${tenantId} AND store = 'shopify' AND phone LIKE ${pattern}`;
    }
    return { handled: true, status: 200, detail: "customer erased" };
  }
  if (topic === "customers/data_request") {
    await logEvent(tenantId, "shopify", "privacy-request", String(customer.id ?? ""), phone, true, "customers/data_request");
    return { handled: true, status: 200, detail: "recorded" };
  }
  return { handled: true, status: 200, detail: "ignored" };
}

/**
 * Zid's delivery carries (at most) the record's id: the workspace and event come from our own signed
 * callback URL, and the full order / cart is re-read through the API so we do not depend on the webhook's
 * payload shape. Falls back to whatever the body itself held.
 */
/** A Zid order we created from the WhatsApp catalog: confirm it as paid once Zid says so (re-checked with Zid). */
async function reconcileCatalogOrderFromZid(tenantId: string, zidOrderId: string): Promise<void> {
  if (!zidOrderId) return;
  const { processOrderPaymentCallback } = await import("./catalog-payments");
  const row = await prisma.catalogOrder.findFirst({ where: { tenantId, paymentId: `zid-${zidOrderId}`, status: "awaiting_payment" }, select: { id: true } });
  if (row) await processOrderPaymentCallback(row.id).catch((error) => console.error("Zid order payment reconcile failed", error));
}

export async function handleZidWebhook(tenantId: string, eventName: string, body: unknown): Promise<WebhookOutcome> {
  // The merchant removed the app: cut the connection and wipe the tokens. The workspace itself stays (Zid does not bill it).
  if (eventName === "app.market.application.uninstall") {
    await disconnectStore(tenantId, "zid");
    const { logAdminAction, getTenantCompanyName } = await import("./subscriptions");
    await logAdminAction(tenantId, await getTenantCompanyName(tenantId), "أزال التاجر تطبيق Linkly من متجره في زد. فُصل المتجر.", "تنبيه", "التكاملات").catch(() => undefined);
    return { handled: true, status: 200, detail: "uninstalled" };
  }
  // Payment changes only matter for the orders we created ourselves; nothing is sent to the customer here.
  if (eventName === "order.payment_status.update") {
    const raw = (body && typeof body === "object" ? (body as Record<string, unknown>) : {}) as Record<string, unknown>;
    const nested = (raw.order && typeof raw.order === "object" ? raw.order : raw.data && typeof raw.data === "object" ? raw.data : {}) as Record<string, unknown>;
    await reconcileCatalogOrderFromZid(tenantId, String(raw.id ?? nested.id ?? ""));
    return { handled: true, status: 200, detail: "payment-checked" };
  }
  let event = parseZidWebhook(eventName, body);
  if (event.type === "order.created" || event.type === "order.status.updated") {
    const full = await fetchZidOrder(tenantId, event.order.id);
    if (full) {
      // A status update's new status may be newer than what the read returned a moment ago; keep the API's view.
      event = { ...event, order: { ...event.order, ...Object.fromEntries(Object.entries(full).filter(([, value]) => value !== "" && value !== 0)) } as StoreOrder };
    }
    await reconcileCatalogOrderFromZid(tenantId, event.order.id);
    if (!event.order.customerPhone) return { handled: true, status: 200, detail: "no-phone" };
  } else if (event.type === "abandoned.cart") {
    const full = event.cart.customerPhone && event.cart.url ? null : await fetchZidCart(tenantId, event.cart.id);
    if (full) event = { ...event, cart: { ...event.cart, ...Object.fromEntries(Object.entries(full).filter(([, value]) => value !== "" && value !== 0)) } as StoreCart };
    if (!event.cart.customerPhone) return { handled: true, status: 200, detail: "no-phone" };
  }
  const detail = await applyStoreEvent(tenantId, "zid", event);
  return { handled: true, status: 200, detail };
}

// ---------- order questions in the conversation ----------

/**
 * When the customer asks where their order is: finds it in the store and answers in the chat.
 * Returns true when it handled the message (so the bot does not also answer). Only answers with the
 * order's details when the order's phone is this conversation's phone (unless the workspace turned that off).
 */
const VERIFY_MINUTES = 10;
const VERIFY_MAX_ATTEMPTS = 3;

/** Stored as the pending reference while the bot waits for the customer to send their order number. */
const AWAITING_NUMBER = "";

/** A message that is only an order number ("230145", "#230145", "٢٣٠١٤٥"), not a phone number. */
export function bareOrderReference(text: string): string {
  const arabicDigits = text.replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  return /^\s*#?\s*\d{4,12}\s*$/.test(arabicDigits) ? extractOrderReference(arabicDigits) : "";
}

function lastFourDigits(phone: string): string {
  return phone.replace(/\D/g, "").slice(-4);
}

async function setPendingVerification(tenantId: string, conversationId: string, reference: string): Promise<void> {
  await ensureTables();
  const expires = new Date(Date.now() + VERIFY_MINUTES * 60_000).toISOString();
  await prisma.$executeRaw`DELETE FROM store_order_verification WHERE conversation_id = ${conversationId}`;
  await prisma.$executeRaw`INSERT INTO store_order_verification (conversation_id, tenant_id, reference, attempts, expires_at) VALUES (${conversationId}, ${tenantId}, ${reference}, 0, ${expires})`;
}

async function getPendingVerification(conversationId: string): Promise<{ reference: string; attempts: number } | null> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ reference: string; attempts: number; expires_at: string }>>`SELECT reference, attempts, expires_at FROM store_order_verification WHERE conversation_id = ${conversationId}`;
  const row = rows[0];
  if (!row) return null;
  if (Date.parse(row.expires_at) < Date.now()) {
    await prisma.$executeRaw`DELETE FROM store_order_verification WHERE conversation_id = ${conversationId}`;
    return null;
  }
  return { reference: row.reference, attempts: Number(row.attempts) };
}

async function clearPendingVerification(conversationId: string): Promise<void> {
  await ensureTables();
  await prisma.$executeRaw`DELETE FROM store_order_verification WHERE conversation_id = ${conversationId}`;
}

async function bumpPendingVerification(conversationId: string): Promise<void> {
  await ensureTables();
  await prisma.$executeRaw`UPDATE store_order_verification SET attempts = attempts + 1 WHERE conversation_id = ${conversationId}`;
}


/**
 * The customer asked to cancel, change or return an order. The bot never does that itself: it acknowledges, tags the
 * conversation, reopens it for the team and leaves an internal note with the order's current status.
 */
async function flagOrderIntent(input: { tenantId: string; conversationId: string; intent: OrderIntent; reference: string; order: StoreOrder | null }): Promise<void> {
  const tagName = INTENT_TAGS[input.intent];
  try {
    const existing = await prisma.tag.findFirst({ where: { tenantId: input.tenantId, name: tagName }, select: { id: true } });
    if (!existing) {
      await prisma.tag.create({ data: { id: `tag-${randomUUID()}`, name: tagName, color: "#dc2626", description: "يُضاف تلقائيًا عندما يطلب العميل إلغاء أو تعديل أو إرجاع طلبه", tenantId: input.tenantId } });
    }
    await prisma.conversationTag.upsert({
      where: { conversationId_tagName: { conversationId: input.conversationId, tagName } },
      create: { conversationId: input.conversationId, tagName },
      update: {}
    });
    await prisma.conversation.updateMany({ where: { id: input.conversationId, status: "closed" }, data: { status: "unassigned", assignee: "بدون موظف" } });
    const now = new Date();
    const order = input.reference ? `الطلب رقم ${input.reference}` : "طلبه";
    const statusPart = input.order ? ` (حالته الحالية في المتجر: ${input.order.statusLabel || input.order.statusSlug})` : "";
    await prisma.message.create({
      data: {
        id: `sys-intent-${randomUUID()}`,
        conversationId: input.conversationId,
        direction: "note",
        text: `العميل يطلب ${INTENT_NOTE_LABEL[input.intent]} ${order}${statusPart}. لم يُنفَّذ أي إجراء تلقائيًا؛ نفّذه من «إدارة الطلبات» في إعدادات المتجر أو من لوحة المتجر.`,
        time: formatMessageTime(now),
        createdAt: now.toISOString(),
        author: "",
        sourceType: "system_order_intent"
      }
    });
  } catch (error) {
    console.error("Order intent flagging failed", error);
  }
}

export async function handleOrderInquiry(input: { tenantId: string; conversationId: string; phone: string; text: string }): Promise<boolean> {
  try {
    const text = input.text.trim();
    if (!text || text.length > 400) return false;

    // The answer to "send the last 4 digits" is a bare number, so it is checked before the question detection below.
    const pending = await getPendingVerification(input.conversationId);
    const awaitingNumber = pending?.reference === AWAITING_NUMBER;
    const digitsOnly = /^\D*(\d{4})\D*$/.exec(text)?.[1] ?? "";
    if (pending && !awaitingNumber && digitsOnly) return answerPendingVerification(input, pending, digitsOnly);

    const reference = extractOrderReference(text);
    const intent = detectOrderIntent(text);
    const asking = looksLikeOrderQuestion(text);
    const bare = bareOrderReference(text);
    // A message that is only a number answers "send your order number", or is an order number sent on its own:
    // then 5+ digits (4 is the phone-digits answer) and not while a bot step waits for an answer that may be a number.
    const numberAlone = Boolean(bare) && (awaitingNumber || (bare.length >= 5 && !(await botStepWaiting(input.conversationId))));
    if (!intent && !asking && !numberAlone && !(reference && /طلب|order/i.test(text))) return false;

    const store = await connectedStore(input.tenantId);
    if (!store) return false;
    const { settings } = await getStoreSettings(input.tenantId, store);
    // The bot's "تتبع الطلب" step asked for the number, so its answer is looked up even with the lookup setting off.
    if (!settings.orderLookup.enabled && !(awaitingNumber && bare)) return false;
    if (awaitingNumber && reference) await clearPendingVerification(input.conversationId);

    const send = (message: string) => sendBotText("whatsapp", { tenantId: input.tenantId, conversationId: input.conversationId, recipientId: input.phone, text: message, author: "الرد الآلي" });

    if (intent) {
      // Only the status of an order that belongs to this phone is shown to the team; the customer gets the acknowledgement either way.
      const found = reference ? await findStoreOrderByReference(store, input.tenantId, reference) : null;
      const own = found && samePhone(found.customerPhone, input.phone) ? found : null;
      await send(settings.orderLookup.intentTexts[intent].replace(/\{\{\s*order\s*\}\}/g, reference ? `الطلب رقم ${reference}` : "طلبك"));
      await flagOrderIntent({ tenantId: input.tenantId, conversationId: input.conversationId, intent, reference, order: own });
      return true;
    }

    if (!reference) {
      await send(settings.orderLookup.askNumberText);
      await setPendingVerification(input.tenantId, input.conversationId, AWAITING_NUMBER);
      return true;
    }
    return await replyWithStoreOrder(input, store, settings, reference);
  } catch (error) {
    console.error("Order inquiry failed", error);
    return false;
  }
}

/** The connected store of this workspace (Salla first), or null. */
async function connectedStore(tenantId: string): Promise<StoreKey | null> {
  for (const candidate of STORES) {
    if (await readStoreTokens(tenantId, candidate)) return candidate;
  }
  return null;
}

async function botStepWaiting(conversationId: string): Promise<boolean> {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { botWaitingNodeId: true } });
  return Boolean(conversation?.botWaitingNodeId);
}

/** Looks up the order the customer named and answers with its status (only to the phone on the order, or after the 4-digit check). */
async function replyWithStoreOrder(input: { tenantId: string; conversationId: string; phone: string }, store: StoreKey, settings: StoreSettings, reference: string): Promise<boolean> {
  const send = (message: string) => sendBotText("whatsapp", { tenantId: input.tenantId, conversationId: input.conversationId, recipientId: input.phone, text: message, author: "الرد الآلي" });
  const order = await findStoreOrderByReference(store, input.tenantId, reference);
  const allowed = order && (!settings.orderLookup.requirePhoneMatch || samePhone(order.customerPhone, input.phone));
  if (!order || !allowed) {
    // From another phone: ask for the last 4 digits of the phone on the order. The question is the same
    // whether the order exists or not, so it gives nothing away; the answer is what is checked.
    if (settings.orderLookup.requirePhoneMatch && settings.orderLookup.verifyWithLastDigits) {
      await setPendingVerification(input.tenantId, input.conversationId, reference);
      await send(settings.orderLookup.askDigitsText);
      return true;
    }
    // The same answer whether it does not exist or belongs to someone else: no hint about other people's orders.
    await send(settings.orderLookup.notFoundText);
    return true;
  }
  const group = orderStatusGroup(order.statusSlug, order.statusLabel);
  await send(renderOrderText(settings.orderLookup.texts[group], order));
  return true;
}

/**
 * The bot's "تتبع الطلب" step for a workspace with a connected store: the status of the customer's latest
 * store orders (found by this chat's phone, Salla), or else a request for the order number, which the next
 * message answers. False when no store is connected (the step then falls back to the catalog's orders).
 */
export async function answerStoreOrderTracking(input: { tenantId: string; conversationId: string; phone: string }): Promise<boolean> {
  try {
    const store = await connectedStore(input.tenantId);
    if (!store) return false;
    const { settings } = await getStoreSettings(input.tenantId, store);
    const send = (message: string) => sendBotText("whatsapp", { tenantId: input.tenantId, conversationId: input.conversationId, recipientId: input.phone, text: message, author: "الرد الآلي" });
    const own = store === "salla" ? await sallaOrdersForCustomer(input.tenantId, input.phone) : null;
    const orders = own?.ok ? own.orders.slice(0, 3) : [];
    if (orders.length) {
      await send(orders.map((order) => renderOrderText(settings.orderLookup.texts[orderStatusGroup(order.statusSlug, order.statusLabel)], order)).join("\n\n"));
      return true;
    }
    await send(settings.orderLookup.askNumberText);
    await setPendingVerification(input.tenantId, input.conversationId, AWAITING_NUMBER);
    return true;
  } catch (error) {
    console.error("Store order tracking failed", error);
    return false;
  }
}

/** The customer answered the "last 4 digits" question: show the order only if they match the phone on it. */
async function answerPendingVerification(
  input: { tenantId: string; conversationId: string; phone: string },
  pending: { reference: string; attempts: number },
  digits: string
): Promise<boolean> {
  const store = await connectedStore(input.tenantId);
  if (!store) {
    await clearPendingVerification(input.conversationId);
    return false;
  }
  const { settings } = await getStoreSettings(input.tenantId, store);
  const send = (message: string) => sendBotText("whatsapp", { tenantId: input.tenantId, conversationId: input.conversationId, recipientId: input.phone, text: message, author: "الرد الآلي" });

  const order = await findStoreOrderByReference(store, input.tenantId, pending.reference);
  if (order && order.customerPhone && lastFourDigits(order.customerPhone) === digits) {
    await clearPendingVerification(input.conversationId);
    const group = orderStatusGroup(order.statusSlug, order.statusLabel);
    await send(renderOrderText(settings.orderLookup.texts[group], order));
    return true;
  }
  // Wrong digits (or no such order): the same refusal, and only a few tries.
  if (pending.attempts + 1 >= VERIFY_MAX_ATTEMPTS) await clearPendingVerification(input.conversationId);
  else await bumpPendingVerification(input.conversationId);
  await send(settings.orderLookup.notFoundText);
  return true;
}
