import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { formatMessageTime } from "./time";
import { describeWhatsAppMessage } from "./whatsapp-inbound-text";
import { normalizeWhatsAppPhone, whatsappThreadIds } from "./whatsapp-inbox";
import { firstChar, wellFormed } from "./first-char";

/**
 * Numbers that stay in the WhatsApp Business app on the phone while they are connected to Linkly (Meta calls this
 * "coexistence"). Such a number is never registered or de-registered by us; Meta reports what is written on the phone
 * ("echoes"), and - once, within 24 hours of connecting - hands over the app's contacts and up to 180 days of chats.
 */

const GRAPH = "https://graph.facebook.com/v22.0";
export const BUSINESS_APP_AUTHOR = "تطبيق واتساب";
export const HISTORY_MEDIA_TEXT = "📎 مرفق من المحادثات السابقة";
/** Meta's code for "the business chose not to share its chat history". */
const HISTORY_DECLINED = 2593109;
const SYNC_WINDOW_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type HistoryStatus = "not_requested" | "requested" | "receiving" | "complete" | "declined" | "failed";
export type CoexistenceState = {
  connectedAt: string;
  contactsRequested: boolean;
  contactsCount: number;
  historyStatus: HistoryStatus;
  historyProgress: number;
  importedMessages: number;
  /** Meta accepts each sync only within 24 hours of connecting. */
  canRetrySync: boolean;
  disconnectedAt: string;
  disconnectReason: string;
};

let tablesReady: Promise<void> | null = null;
function ensureTables() {
  tablesReady ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS whatsapp_business_app_numbers (
      phone_number_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      waba_id TEXT NOT NULL,
      connected_at TEXT NOT NULL,
      contacts_requested INTEGER NOT NULL DEFAULT 0,
      history_status TEXT NOT NULL DEFAULT 'not_requested',
      history_progress INTEGER NOT NULL DEFAULT 0,
      imported_messages INTEGER NOT NULL DEFAULT 0,
      disconnected_at TEXT NOT NULL DEFAULT '',
      disconnect_reason TEXT NOT NULL DEFAULT ''
    )`);
    // The names saved in the phone. Kept aside on purpose: a personal contact must not become a customer (or a campaign
    // recipient) just because it is in the address book.
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS whatsapp_business_app_contacts (
      tenant_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      name TEXT NOT NULL,
      PRIMARY KEY (tenant_id, phone)
    )`);
  })().catch((error) => {
    tablesReady = null;
    throw error;
  });
  return tablesReady;
}

type Row = {
  phone_number_id: string; tenant_id: string; waba_id: string; connected_at: string; contacts_requested: number;
  history_status: string; history_progress: number; imported_messages: number; disconnected_at: string; disconnect_reason: string;
};

async function readRow(phoneNumberId: string): Promise<Row | null> {
  if (!phoneNumberId) return null;
  await ensureTables();
  const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM whatsapp_business_app_numbers WHERE phone_number_id = ${phoneNumberId}`;
  return rows[0] ?? null;
}

export async function getCoexistenceState(tenantId: string, phoneNumberId: string, now = new Date()): Promise<CoexistenceState | null> {
  const row = await readRow(phoneNumberId);
  if (!row || row.tenant_id !== tenantId) return null;
  const contacts = await prisma.$queryRaw<Array<{ total: bigint | number }>>`SELECT COUNT(*) AS total FROM whatsapp_business_app_contacts WHERE tenant_id = ${tenantId}`;
  const historyStatus = row.history_status as HistoryStatus;
  const inWindow = now.getTime() - Date.parse(row.connected_at) < SYNC_WINDOW_MS;
  return {
    connectedAt: row.connected_at,
    contactsRequested: Number(row.contacts_requested) === 1,
    contactsCount: Number(contacts[0]?.total ?? 0),
    historyStatus,
    historyProgress: Number(row.history_progress),
    importedMessages: Number(row.imported_messages),
    canRetrySync: inWindow && !row.disconnected_at && (Number(row.contacts_requested) !== 1 || historyStatus === "failed" || historyStatus === "not_requested"),
    disconnectedAt: row.disconnected_at,
    disconnectReason: row.disconnect_reason
  };
}

export type BusinessAppPhone = { id: string; displayPhoneNumber: string; verifiedName: string };

/**
 * The number of the business account that lives in the WhatsApp Business app. After connecting such a number Meta only
 * tells the browser the account id, so the number itself is looked up here.
 */
export async function findBusinessAppPhone(wabaId: string, accessToken: string): Promise<BusinessAppPhone | null> {
  if (!wabaId || !accessToken) return null;
  try {
    const response = await fetch(`${GRAPH}/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,is_on_biz_app,platform_type`, {
      headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000)
    });
    const payload = await response.json().catch(() => null) as { data?: Array<{ id?: string; display_phone_number?: string; verified_name?: string; is_on_biz_app?: boolean }> } | null;
    const phone = response.ok ? payload?.data?.find((item) => item.id && item.is_on_biz_app === true) : undefined;
    if (!phone?.id) {
      console.error("No WhatsApp Business app number found on the account", { wabaId, status: response.status, numbers: payload?.data?.length ?? 0 });
      return null;
    }
    return { id: phone.id, displayPhoneNumber: phone.display_phone_number ?? "", verifiedName: phone.verified_name ?? "" };
  } catch (error) {
    console.error("WhatsApp Business app number lookup failed", error);
    return null;
  }
}

/** Whether Meta says this number is also used in the Business app. Such a number must never be registered by us. */
export async function isBusinessAppNumber(phoneNumberId: string, accessToken: string): Promise<boolean> {
  if (!phoneNumberId || !accessToken) return false;
  try {
    const row = await readRow(phoneNumberId);
    if (row && !row.disconnected_at) return true;
    const response = await fetch(`${GRAPH}/${phoneNumberId}?fields=is_on_biz_app`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000) });
    const payload = await response.json().catch(() => null) as { is_on_biz_app?: boolean } | null;
    return response.ok && payload?.is_on_biz_app === true;
  } catch {
    return false;
  }
}

async function requestSync(phoneNumberId: string, accessToken: string, syncType: "smb_app_state_sync" | "history"): Promise<boolean> {
  try {
    const response = await fetch(`${GRAPH}/${phoneNumberId}/smb_app_data`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", sync_type: syncType }),
      signal: AbortSignal.timeout(15000)
    });
    const payload = await response.json().catch(() => null) as { request_id?: string; error?: { code?: number; message?: string } } | null;
    if (!response.ok) {
      console.error("WhatsApp Business app sync request failed", { phoneNumberId, syncType, code: payload?.error?.code, message: payload?.error?.message });
      return false;
    }
    console.warn("WhatsApp Business app sync requested", { phoneNumberId, syncType, requestId: payload?.request_id });
    return true;
  } catch (error) {
    console.error("WhatsApp Business app sync request errored", { phoneNumberId, syncType, error });
    return false;
  }
}

/**
 * Asks for whatever has not been handed over yet: contacts first, then history (Meta's order). Each can be asked for once
 * per connection, so one that was accepted is never repeated. Never throws.
 */
export async function requestBusinessAppSync(tenantId: string, phoneNumberId: string, accessToken: string): Promise<void> {
  const row = await readRow(phoneNumberId);
  if (!row || row.tenant_id !== tenantId || row.disconnected_at) return;
  if (Number(row.contacts_requested) !== 1 && await requestSync(phoneNumberId, accessToken, "smb_app_state_sync")) {
    await prisma.$executeRaw`UPDATE whatsapp_business_app_numbers SET contacts_requested = 1 WHERE phone_number_id = ${phoneNumberId}`;
  }
  if (row.history_status === "not_requested" || row.history_status === "failed") {
    const accepted = await requestSync(phoneNumberId, accessToken, "history");
    const status: HistoryStatus = accepted ? "requested" : "failed";
    // A history webhook may already have arrived while the request was answering; it wins over "requested".
    await prisma.$executeRaw`UPDATE whatsapp_business_app_numbers SET history_status = ${status} WHERE phone_number_id = ${phoneNumberId} AND history_status IN ('not_requested', 'failed')`;
  }
}

/** Records a just-connected Business app number (a new connection starts its sync from zero) and asks for the sync. */
export async function startBusinessAppConnection(input: { tenantId: string; phoneNumberId: string; wabaId: string; accessToken: string; now?: Date }) {
  await ensureTables();
  const connectedAt = (input.now ?? new Date()).toISOString();
  await prisma.$executeRaw`DELETE FROM whatsapp_business_app_numbers WHERE phone_number_id = ${input.phoneNumberId}`;
  await prisma.$executeRaw`INSERT INTO whatsapp_business_app_numbers (phone_number_id, tenant_id, waba_id, connected_at) VALUES (${input.phoneNumberId}, ${input.tenantId}, ${input.wabaId}, ${connectedAt})`;
  await requestBusinessAppSync(input.tenantId, input.phoneNumberId, input.accessToken);
}

/** The number was connected the ordinary way again: it is no longer treated as a Business app number. */
export async function forgetBusinessAppConnection(phoneNumberId: string) {
  if (!phoneNumberId) return;
  await ensureTables();
  await prisma.$executeRaw`DELETE FROM whatsapp_business_app_numbers WHERE phone_number_id = ${phoneNumberId}`;
}

export async function deleteBusinessAppData(tenantId: string) {
  await ensureTables();
  await prisma.$executeRaw`DELETE FROM whatsapp_business_app_numbers WHERE tenant_id = ${tenantId}`;
  await prisma.$executeRaw`DELETE FROM whatsapp_business_app_contacts WHERE tenant_id = ${tenantId}`;
}

type Payload = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- Provider webhook payloads are polymorphic.

const sentAt = (message: Payload) => (message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date());
const isFallbackName = (name: string) => /^عميل (\d{1,4}|واتساب)$/.test(name);

/** Contacts added, renamed or removed in the phone. Only people who are already customers are renamed. */
export async function handleBusinessAppContacts(tenantId: string, value: Payload) {
  const items = Array.isArray(value.state_sync) ? value.state_sync : [];
  if (!items.length) return 0;
  await ensureSchema();
  await ensureTables();
  let handled = 0;
  for (const item of items) {
    if (item.type !== "contact") continue;
    const phone = normalizeWhatsAppPhone(String(item.contact?.phone_number ?? ""));
    if (!phone) continue;
    if (item.action === "remove") {
      await prisma.$executeRaw`DELETE FROM whatsapp_business_app_contacts WHERE tenant_id = ${tenantId} AND phone = ${phone}`;
      handled += 1;
      continue;
    }
    const name = wellFormed(String(item.contact?.full_name || item.contact?.first_name || "").trim()).slice(0, 120);
    if (!name) continue;
    await prisma.$executeRaw`DELETE FROM whatsapp_business_app_contacts WHERE tenant_id = ${tenantId} AND phone = ${phone}`;
    await prisma.$executeRaw`INSERT INTO whatsapp_business_app_contacts (tenant_id, phone, name) VALUES (${tenantId}, ${phone}, ${name})`;
    const { customerId } = whatsappThreadIds(tenantId, phone);
    const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { name: true } });
    if (customer && isFallbackName(customer.name)) {
      await prisma.customer.update({ where: { id: customerId }, data: { name, initial: firstChar(name) || "ع" } });
    }
    handled += 1;
  }
  return handled;
}

async function contactName(tenantId: string, phone: string) {
  const rows = await prisma.$queryRaw<Array<{ name: string }>>`SELECT name FROM whatsapp_business_app_contacts WHERE tenant_id = ${tenantId} AND phone = ${phone}`;
  return rows[0]?.name ?? "";
}

const CHUNK = 400;

/** One old chat: stored quietly - no unread count, no bot, no automations, and a chat that is new here arrives closed. */
async function importThread(tenantId: string, businessPhone: string, thread: Payload, now: Date) {
  const phone = normalizeWhatsAppPhone(String(thread.context?.wa_id || thread.id || ""));
  const messages: Payload[] = Array.isArray(thread.messages) ? thread.messages.filter((message: Payload) => message?.id) : [];
  if (!phone || !messages.length) return 0;

  const known = new Set<string>();
  for (let start = 0; start < messages.length; start += CHUNK) {
    const ids = messages.slice(start, start + CHUNK).flatMap((message) => [`wa-${message.id}`, `wa-out-${message.id}`]);
    for (const found of await prisma.message.findMany({ where: { id: { in: ids } }, select: { id: true } })) known.add(found.id);
  }

  const { customerId, conversationId } = whatsappThreadIds(tenantId, phone);
  const rows = new Map<string, { id: string; conversationId: string; direction: string; text: string; time: string; createdAt: string; author: string; deliveryStatus: string }>();
  for (const message of messages) {
    if (known.has(`wa-${message.id}`) || known.has(`wa-out-${message.id}`) || message.type === "revoke" || message.type === "edit") continue;
    const fromBusiness = Boolean(message.to) || normalizeWhatsAppPhone(String(message.from ?? "")) === businessPhone;
    const at = sentAt(message);
    const delivery = String(message.history_context?.status ?? "").toLowerCase();
    rows.set(`wa-${message.id}`, {
      id: `wa-${message.id}`,
      conversationId,
      direction: fromBusiness ? "out" : "in",
      text: wellFormed(message.type === "media_placeholder" ? HISTORY_MEDIA_TEXT : describeWhatsAppMessage(message).text),
      time: formatMessageTime(at),
      createdAt: at.toISOString(),
      author: fromBusiness ? BUSINESS_APP_AUTHOR : "",
      deliveryStatus: fromBusiness ? (delivery === "played" ? "read" : delivery === "error" ? "failed" : delivery === "pending" ? "" : delivery) : ""
    });
  }
  if (!rows.size) return 0;

  const ordered = [...rows.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const newest = ordered[ordered.length - 1];
  const newestIn = ordered.filter((row) => row.direction === "in").pop();
  const savedName = await contactName(tenantId, phone);
  const name = savedName || `عميل ${phone.slice(-4)}`;

  await prisma.$transaction(async (tx) => {
    await tx.customer.upsert({
      where: { id: customerId },
      update: {},
      create: { id: customerId, name, phone, initial: firstChar(savedName) || phone.slice(-1), tenantId }
    });
    const existing = await tx.conversation.findUnique({ where: { id: conversationId }, select: { lastActivityAt: true } });
    if (!existing) {
      await tx.conversation.create({
        data: {
          id: conversationId, customerId, channel: "whatsapp", lastMessage: newest.text, status: "closed", assignee: "بدون موظف", unread: 0,
          windowExpired: newestIn && now.getTime() - Date.parse(newestIn.createdAt) < DAY_MS ? 0 : 1,
          lastActivityAt: newest.createdAt, tenantId
        }
      });
    } else if (newest.createdAt > existing.lastActivityAt) {
      await tx.conversation.update({ where: { id: conversationId }, data: { lastMessage: newest.text, lastActivityAt: newest.createdAt } });
    }
    for (let start = 0; start < ordered.length; start += CHUNK) await tx.message.createMany({ data: ordered.slice(start, start + CHUNK) });
  }, { timeout: 30000 });
  return ordered.length;
}

/** A batch of old chats (or the news that the business declined to share them). */
export async function handleBusinessAppHistory(tenantId: string, phoneNumberId: string, value: Payload, now = new Date()) {
  const batches: Payload[] = Array.isArray(value.history) ? value.history : [];
  if (!batches.length) return 0;
  await ensureSchema();
  await ensureTables();
  const businessPhone = normalizeWhatsAppPhone(String(value.metadata?.display_phone_number ?? ""));
  let imported = 0;
  let progress = 0;
  let declined = false;
  for (const batch of batches) {
    if (batch.errors?.some((error: Payload) => Number(error.code) === HISTORY_DECLINED)) {
      declined = true;
      continue;
    }
    progress = Math.max(progress, Math.min(100, Number(batch.metadata?.progress) || 0));
    for (const thread of Array.isArray(batch.threads) ? batch.threads : []) imported += await importThread(tenantId, businessPhone, thread, now);
  }
  const row = await readRow(phoneNumberId);
  if (row && row.tenant_id === tenantId) {
    const total = Number(row.imported_messages) + imported;
    const best = Math.max(Number(row.history_progress), progress);
    const status: HistoryStatus = declined ? "declined" : best >= 100 ? "complete" : "receiving";
    await prisma.$executeRaw`UPDATE whatsapp_business_app_numbers SET history_status = ${status}, history_progress = ${best}, imported_messages = ${total} WHERE phone_number_id = ${phoneNumberId}`;
  }
  return imported;
}

/** Meta's notice that the business removed Linkly from the phone app. Only Business app connections are affected. */
export async function handleBusinessAppRemoved(value: Payload, now = new Date()) {
  if (value.event !== "PARTNER_REMOVED") return false;
  const wabaId = String(value.waba_info?.waba_id ?? "");
  if (!wabaId) return false;
  await ensureTables();
  const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM whatsapp_business_app_numbers WHERE waba_id = ${wabaId} AND disconnected_at = ''`;
  for (const row of rows) {
    const reason = String(value.disconnection_info?.reason ?? "");
    await prisma.$executeRaw`UPDATE whatsapp_business_app_numbers SET disconnected_at = ${now.toISOString()}, disconnect_reason = ${reason} WHERE phone_number_id = ${row.phone_number_id}`;
    await prisma.integrationSetting.updateMany({ where: { tenantId: row.tenant_id, provider: "whatsapp_cloud", phoneNumberId: row.phone_number_id }, data: { status: "pending" } });
  }
  return rows.length > 0;
}
