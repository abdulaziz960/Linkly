import { addPurchasedCredit, updateCredit } from "./message-credit";
import { requiresCampaignLinkTracking } from "./campaign-validation";
import { billingTenantFor } from "./workspaces/store";
import ExcelJS from "exceljs";
import { graphFetch } from "./demo-mode";
import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { ensureSchema, getIntegrationSettings } from "./database";
import { analyzeRows, type RecipientAnalysis } from "./phone-validation";
import { recordWhatsAppSendOutcome, whatsappSendErrorCode } from "./whatsapp-billing";
import type { Prisma } from "@prisma/client";
import { formatRate } from "./campaign-metrics";

export type ParsedRecipient = { phone: string; name: string };

/** Tags typed as "vip, رمضان" become the stored comma-separated form: trimmed, unique, at most 8, 24 characters each. */
export function parseCampaignTags(input: string): string {
  const tags = input.split(/[,،]/).map((tag) => tag.trim().slice(0, 24)).filter(Boolean);
  return [...new Set(tags)].slice(0, 8).join(",");
}

export const MAX_CAMPAIGN_RECIPIENTS = 10_000;
export const MAX_CAMPAIGN_FILE_BYTES = 5 * 1024 * 1024;
// WhatsApp's own template-media limits: 5MB for images, 16MB for video/documents.
export const MAX_CAMPAIGN_MEDIA_BYTES = 16 * 1024 * 1024;

/**
 * The campaign scheduler UI sends a plain `datetime-local` value (e.g.
 * "2026-09-01T10:00", no timezone) representing the wall-clock time the
 * user picked in Riyadh. `new Date(value)` on a string with no timezone
 * designator parses it in the *runtime's* local timezone - UTC on this
 * server - silently shifting every schedule 3 hours later than intended.
 * Saudi Arabia doesn't observe DST, so a fixed +03:00 offset is always correct.
 */
export function parseRiyadhDateTime(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const withSeconds = /T\d{2}:\d{2}$/.test(trimmed) ? `${trimmed}:00` : trimmed;
  const date = new Date(`${withSeconds}+03:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

const marketingMessagePrices = [
  { min: 1, max: 999, halalasPerThousand: 3200 },
  { min: 1000, max: 5000, halalasPerThousand: 3000 },
  { min: 5001, max: 10000, halalasPerThousand: 2800 },
  { min: 10001, max: 25000, halalasPerThousand: 2600 },
  { min: 25001, max: 50000, halalasPerThousand: 2300 },
  { min: 50001, max: 100000, halalasPerThousand: 2000 },
  { min: 100001, max: 150000, halalasPerThousand: 1800 },
  { min: 150001, max: 250000, halalasPerThousand: 1600 },
  { min: 250001, max: 500000, halalasPerThousand: 1400 },
  { min: 500001, max: 1000000, halalasPerThousand: 1200 }
];

/** Source of truth for pricing - never trust a client-supplied amount. */
export function calculateChargeAmount(messages: number): number | null {
  const halalas = calculateChargeAmountHalalas(messages);
  return halalas === null ? null : halalas / 100;
}

export function calculateChargeAmountHalalas(messages: number): number | null {
  const tier = marketingMessagePrices.find((t) => messages >= t.min && messages <= t.max);
  if (!tier) return null;
  return Math.round((messages * tier.halalasPerThousand) / 1000);
}

function parseCsvRows(text: string): Array<{ line: number; phone: string; name: string }> {
  return text
    .split(/\r?\n/)
    .map((line, index) => ({ line: index + 1, cells: line.trim().split(",").map((cell) => cell.trim().replace(/^"|"$/g, "")) }))
    .filter(({ cells }) => cells.some(Boolean))
    .map(({ line, cells }) => ({ line, phone: cells[0] || "", name: cells[1] || "" }));
}

function cellText(value: ExcelJS.CellValue) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if ("text" in value) return String(value.text).trim();
    if ("result" in value) return String(value.result ?? "").trim();
    if ("richText" in value) return value.richText.map((part) => part.text).join("").trim();
  }
  return String(value).trim();
}

async function spreadsheetRows(buffer: Buffer): Promise<Array<{ line: number; phone: string; name: string }>> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const rows: Array<{ line: number; phone: string; name: string }> = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rows.length >= MAX_CAMPAIGN_RECIPIENTS * 2) return;
    rows.push({ line: rowNumber, phone: cellText(row.getCell(1).value), name: cellText(row.getCell(2).value) });
  });
  return rows;
}

/** Reads an uploaded file and sorts its rows into numbers that can be messaged and numbers that cannot, with the reason. */
export async function analyzeRecipientFile(buffer: Buffer, filename: string): Promise<RecipientAnalysis> {
  const isCsv = filename.toLowerCase().endsWith(".csv");
  const rows = isCsv ? parseCsvRows(buffer.toString("utf-8")) : await spreadsheetRows(buffer);
  return analyzeRows(rows, MAX_CAMPAIGN_RECIPIENTS);
}

export async function parseRecipientFile(buffer: Buffer, filename: string): Promise<ParsedRecipient[]> {
  return (await analyzeRecipientFile(buffer, filename)).valid;
}

export async function getCampaignBalance(tenantId: string): Promise<number> {
  await ensureSchema();
  // A project of a multi-project account shares the account's message credit.
  tenantId = await billingTenantFor(tenantId);
  const row = await prisma.campaignBalance.findUnique({ where: { tenantId } });
  return row?.balance ?? 0;
}

async function adjustCampaignBalance(tenantId: string, delta: number) {
  tenantId = await billingTenantFor(tenantId);
  await prisma.campaignBalance.upsert({
    where: { tenantId },
    update: { balance: { increment: delta }, updatedAt: new Date().toISOString() },
    create: { tenantId, balance: Math.max(0, delta), updatedAt: new Date().toISOString() }
  });
}

async function reserveCampaignCredit(tenantId: string) {
  tenantId = await billingTenantFor(tenantId);
  const result = await prisma.campaignBalance.updateMany({
    where: { tenantId, balance: { gte: 1 } },
    data: { balance: { decrement: 1 }, updatedAt: new Date().toISOString() }
  });
  return result.count === 1;
}

/**
 * Records the size of a real top-up as the new "100%" baseline for low-balance
 * alerts. Deliberately separate from adjustCampaignBalance, which is also used
 * for small +1 refunds on a failed send - those must not redefine the baseline.
 */
async function recordTopUp(tenantId: string, messages: number) {
  tenantId = await billingTenantFor(tenantId);
  // Bought or added by hand: this part of the balance survives a renewal (lib/message-credit.ts).
  await updateCredit({
    read: async () => {
      const row = await prisma.campaignBalance.findUnique({ where: { tenantId } });
      return row ? { balance: row.balance, purchased: row.purchasedBalance } : null;
    },
    swap: async (previous, next) => (await prisma.campaignBalance.updateMany({
      where: { tenantId, balance: previous.balance, purchasedBalance: previous.purchased },
      data: { balance: next.balance, purchasedBalance: next.purchased, lastTopUpAmount: messages, updatedAt: new Date().toISOString() }
    })).count === 1,
    insert: async (next) => { await prisma.campaignBalance.create({ data: { tenantId, balance: next.balance, purchasedBalance: next.purchased, lastTopUpAmount: messages, updatedAt: new Date().toISOString() } }); }
  }, (previous) => addPurchasedCredit({ ...previous, messages }));
}

/** Credits confirmed, paid balance - called from the Moyasar webhook once a payment succeeds. */
export async function creditCampaignBalance(tenantId: string, messages: number) {
  await ensureSchema();
  await recordTopUp(tenantId, messages);
}

/** Manual balance top-up from the admin panel - recorded as a completed payment so it shows in the client's own transaction history. */
export async function addManualCampaignBalance(tenantId: string, messages: number, amount: number) {
  await ensureSchema();
  const now = new Date().toISOString();
  const payment = await prisma.campaignPayment.create({
    data: {
      id: `pay-manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tenantId,
      messages,
      amount,
      amountHalalas: Math.round(amount * 100),
      status: "مكتمل",
      moyasarId: "",
      paymentUrl: "",
      createdAt: now,
      completedAt: now,
      gateway: "manual",
      gatewayStatus: "paid",
      paymentMethod: "manual",
      initiatedBy: "admin"
    }
  });
  await recordTopUp(tenantId, messages);
  return payment;
}

/** The per-campaign constants of a send, read once per batch instead of once per recipient. */
export type PrefetchedSendContext = {
  settings: Awaited<ReturnType<typeof getIntegrationSettings>>;
  templateRecord: Awaited<ReturnType<typeof findSendTemplate>>;
};

/** The approved template without its image/video (up to 16 MB): Meta downloads that itself, a send only needs to know it exists. */
async function findSendTemplate(tenantId: string, name: string) {
  const where = { tenantId, name, status: "معتمد" };
  const [template, withMedia] = await Promise.all([
    prisma.template.findFirst({ where, omit: { headerMedia: true, headerMediaDataUrl: true } }),
    prisma.template.count({ where: { ...where, headerMediaDataUrl: { not: "" } } })
  ]);
  return template && { ...template, hasHeaderMedia: withMedia > 0 };
}

async function loadSendContext(tenantId: string, templateName: string): Promise<PrefetchedSendContext> {
  const [settings, templateRecord] = await Promise.all([
    getIntegrationSettings("whatsapp", tenantId),
    findSendTemplate(tenantId, templateName)
  ]);
  return { settings, templateRecord };
}

/**
 * `bodyValues` fills the body variables by position (1st variable = bodyValues[0], ...). Variables beyond the
 * list, or when it is omitted, get the recipient's name as before. Used by order and cart messages, whose
 * templates carry the order number, the status, a link...
 */
export async function sendWhatsAppTemplate(tenantId: string, to: string, templateName: string, language: string, recipientName = "", campaignId = "", campaignHasHeaderMedia = false, trackingCode = "", bodyValues: string[] = [], prefetched?: PrefetchedSendContext) {
  const settings = prefetched?.settings ?? await getIntegrationSettings("whatsapp", tenantId);
  const phoneNumberId = settings.phoneNumberId?.trim();
  const accessToken = settings.accessToken?.trim();
  if (!phoneNumberId || !accessToken) return { ok: false as const, error: "واتساب غير مربوط لهذا الحساب" };

  const languageCode = language === "Arabic" || language === "العربية" || !language ? "ar" : language === "English" || language === "الإنجليزية" ? "en_US" : language;
  const templateRecord = prefetched?.templateRecord ?? await findSendTemplate(tenantId, templateName);
  if (!templateRecord) return { ok: false as const, error: "قالب واتساب غير موجود أو غير معتمد" };

  const baseUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "https://linklysa.io").replace(/\/$/, "");

  // WhatsApp templates use one of two variable formats, fixed at creation:
  // positional ({{1}}, {{2}}, ...) or named ({{customer_name}}, ...) - Meta
  // rejects a send whose parameters don't match the format the template was
  // actually created with (error #132012 "Parameter format does not match
  // format in the created template"). We only ever built positional
  // parameters here, which broke for any template using named variables
  // (the WhatsApp Manager UI has increasingly defaulted to named format).
  // Detect the format from the placeholders in our own synced copy of the
  // template text instead of assuming one or the other.
  const placeholders = [...templateRecord.message.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((match) => match[1]);
  const value = recipientName.trim() || "عميلنا";
  const isNamedFormat = placeholders.some((placeholder) => !/^\d+$/.test(placeholder));

  const components: Array<Record<string, unknown>> = [];

  // A template with an IMAGE/VIDEO/DOCUMENT header is a required component
  // on every send, not just at creation - omitting it is a second cause of
  // the same #132012 mismatch error, distinct from the body-format bug
  // above. Meta doesn't accept the one-time upload handle used to register
  // the template here; it needs a plain URL it can re-fetch. WhatsApp's
  // header *format* is fixed by the approved template, but the media itself
  // is meant to vary per send - prefer whatever the campaign attached, and
  // fall back to the template's own saved media otherwise.
  const needsHeaderMedia = ["IMAGE", "VIDEO", "DOCUMENT"].includes(templateRecord.headerType);
  if (needsHeaderMedia && (campaignHasHeaderMedia || templateRecord.hasHeaderMedia)) {
    const mediaUrl = campaignHasHeaderMedia
      ? `${baseUrl}/api/whatsapp/campaign-media/${campaignId}`
      : `${baseUrl}/api/whatsapp/template-media/${templateRecord.mediaToken || templateRecord.id}`;
    const mediaKey = templateRecord.headerType.toLowerCase();
    components.push({ type: "header", parameters: [{ type: mediaKey, [mediaKey]: { link: mediaUrl } }] });
  } else if (needsHeaderMedia) {
    return { ok: false as const, error: "هذا القالب يحتاج صورة/فيديو بالرأس - ارفعها مع الحملة أو من إعدادات القالب قبل الإرسال" };
  }

  const headerPlaceholders = templateRecord.headerType === "TEXT"
    ? [...templateRecord.headerText.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((match) => match[1])
    : [];
  if (headerPlaceholders.length) {
    const headerIsNamed = headerPlaceholders.some((placeholder) => !/^\d+$/.test(placeholder));
    components.push({
      type: "header",
      parameters: headerIsNamed
        ? headerPlaceholders.map((name) => ({ type: "text", parameter_name: name, text: value }))
        : headerPlaceholders.map(() => ({ type: "text", text: value }))
    });
  }

  // A URL button ending in "{{1}}" (set up in the template editor, see
  // TemplatesView.tsx) is a dynamic per-send suffix - the recipient's
  // tracking link then goes on the BUTTON instead of inline in the body
  // text. A template built this way is useless without a tracking code to
  // fill it, so treat that combination as a hard error rather than silently
  // sending a broken link.
  const hasDynamicUrlButton = requiresCampaignLinkTracking(templateRecord);
  if (hasDynamicUrlButton && !trackingCode) {
    return { ok: false as const, error: "هذا القالب يحتاج تفعيل تتبع الروابط لهذه الحملة - الزر يعتمد على رابط تتبع لكل عميل" };
  }

  // Without a dynamic button, link tracking falls back to embedding the
  // full tracking link as plain body text (the original convention).
  const linkUrl = !hasDynamicUrlButton && trackingCode ? `${baseUrl}/api/campaigns/t/${trackingCode}` : "";

  if (placeholders.length) {
    // With link tracking, the LAST body variable carries the recipient's
    // tracking link and every earlier one still carries their name - lets a
    // template do "{{1}} name ... {{2}} link" as well as the single-variable
    // "{{1}} link" case (trivially "last" too), without the caller having to
    // know which position means what.
    const bodyValueAt = (position: number, total: number) => bodyValues[position]?.trim() || (linkUrl && position === total - 1 ? linkUrl : value);
    const positionalCount = isNamedFormat ? placeholders.length : Math.max(...placeholders.map(Number));
    components.push({
      type: "body",
      parameters: isNamedFormat
        ? placeholders.map((name, index) => ({ type: "text", parameter_name: name, text: bodyValueAt(index, placeholders.length) }))
        : Array.from({ length: positionalCount }, (_, index) => ({ type: "text", text: bodyValueAt(index, positionalCount) }))
    });
  }

  if (hasDynamicUrlButton) {
    components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: trackingCode }] });
  }

  const response = await graphFetch(`https://graph.facebook.com/v22.0/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "template",
      template: {
        name: templateName,
        language: { code: languageCode },
        ...(components.length ? { components } : {})
      }
    })
  });
  const payload = await response.json().catch(() => null) as { messages?: Array<{ id?: string }>; error?: { message?: string; code?: number } } | null;

  if (!response.ok) {
    await recordWhatsAppSendOutcome({
      tenantId: settings.tenantId,
      ok: false,
      hadIssueFlag: Boolean(settings.whatsappPaymentIssueAt),
      errorCode: whatsappSendErrorCode(payload)
    });
    return { ok: false as const, error: payload?.error?.message || "تعذر الإرسال عبر واتساب", code: payload?.error?.code };
  }
  if (settings.whatsappPaymentIssueAt) {
    await recordWhatsAppSendOutcome({ tenantId: settings.tenantId, ok: true, hadIssueFlag: true });
  }
  return { ok: true as const, messageId: payload?.messages?.[0]?.id || "" };
}

function recalcProgress(sent: number, total: number) {
  return `${formatRate(sent, total)}%`;
}

/** Flips scheduled campaigns whose time has come to "قيد الإرسال" so the batch processor picks them up. */
export async function activateDueScheduledCampaigns(tenantId: string) {
  await ensureSchema();
  const now = new Date().toISOString();
  await prisma.campaign.updateMany({
    where: { tenantId, status: "مجدولة", scheduledAt: { not: "", lte: now } },
    data: { status: "قيد الإرسال" }
  });
}

/** Creates one campaign + its recipient rows. Shared by the one-off create route and every recurring-campaign firing, so the two paths can never drift apart. */
export async function spawnCampaignOccurrence(tx: Prisma.TransactionClient, params: {
  tenantId: string;
  name: string;
  templateName: string;
  language: string;
  headerMediaDataUrl: string;
  recipients: ParsedRecipient[];
  status: string;
  scheduledAt?: string;
  recurrenceId?: string;
  linkTrackingEnabled?: boolean;
  destinationUrl?: string;
  description?: string;
  tags?: string;
}): Promise<string> {
  const campaignId = `camp-${randomUUID()}`;
  // One row per phone: a duplicate would share its id with the first and silently not be created, leaving the stored
  // audience size higher than the recipients that exist.
  const seenPhones = new Set<string>();
  const recipients = params.recipients.filter((recipient) => (seenPhones.has(recipient.phone) ? false : (seenPhones.add(recipient.phone), true)));
  await tx.campaign.create({
    data: {
      id: campaignId,
      tenantId: params.tenantId,
      name: params.name,
      channel: "whatsapp",
      templateName: params.templateName,
      language: params.language,
      scheduledAt: params.scheduledAt || "",
      headerMediaDataUrl: params.headerMediaDataUrl,
      sent: 0,
      total: recipients.length,
      progress: "0%",
      status: params.status,
      recurrenceId: params.recurrenceId || "",
      linkTrackingEnabled: params.linkTrackingEnabled ? 1 : 0,
      destinationUrl: params.destinationUrl || "",
      description: params.description || "",
      tags: params.tags || "",
      updatedAt: new Date().toISOString()
    }
  });
  await tx.campaignRecipient.createMany({
    data: recipients.map((recipient) => ({
      id: `cr-${campaignId}-${recipient.phone}`,
      campaignId,
      tenantId: params.tenantId,
      phone: recipient.phone,
      name: recipient.name,
      status: "قيد الإرسال",
      createdAt: new Date().toISOString()
    }))
  });
  return campaignId;
}

/** Fixed cadences only (no RRULE) - always adds whole days, so "monthly" is a 30-day interval, not a calendar month. */
export function nextRecurrenceRun(current: Date, intervalDays: number): Date {
  return new Date(current.getTime() + intervalDays * 24 * 60 * 60 * 1000);
}

export function isRecurrenceExpired(nextRunAt: string, endAt: string): boolean {
  if (!endAt) return false;
  const next = new Date(nextRunAt).getTime();
  const end = new Date(endAt).getTime();
  if (Number.isNaN(next) || Number.isNaN(end)) return false;
  return next > end;
}

/** Creates a recurring campaign series and immediately spawns its first occurrence. */
export async function createRecurringCampaign(tenantId: string, params: {
  name: string;
  templateName: string;
  language: string;
  headerMediaDataUrl: string;
  recipients: ParsedRecipient[];
  intervalDays: number;
  startAt: Date | null;
  endAt: string;
}) {
  await ensureSchema();
  const now = new Date();
  const isFutureStart = Boolean(params.startAt && params.startAt.getTime() > now.getTime());
  const recurrenceId = `crec-${randomUUID()}`;
  const firstRunAt = isFutureStart && params.startAt ? params.startAt : now;
  const nextRunAt = nextRecurrenceRun(firstRunAt, params.intervalDays).toISOString();

  const campaignId = await prisma.$transaction(async (tx) => {
    await tx.campaignRecurrence.create({
      data: {
        id: recurrenceId,
        tenantId,
        name: params.name,
        templateName: params.templateName,
        language: params.language,
        headerMediaDataUrl: params.headerMediaDataUrl,
        recipientsJson: JSON.stringify(params.recipients),
        intervalDays: params.intervalDays,
        nextRunAt,
        endAt: params.endAt,
        occurrences: 1,
        status: "نشطة",
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      }
    });

    return spawnCampaignOccurrence(tx, {
      tenantId,
      name: params.name,
      templateName: params.templateName,
      language: params.language,
      headerMediaDataUrl: params.headerMediaDataUrl,
      recipients: params.recipients,
      status: isFutureStart ? "مجدولة" : "قيد الإرسال",
      scheduledAt: isFutureStart && params.startAt ? params.startAt.toISOString() : "",
      recurrenceId
    });
  });

  return { recurrenceId, campaignId };
}

/** Fires any recurring series whose next run has come due, spawning a fresh occurrence and advancing the schedule. */
export async function activateDueRecurringCampaigns(tenantId: string) {
  await ensureSchema();
  const now = new Date();
  const due = await prisma.campaignRecurrence.findMany({
    where: { tenantId, status: "نشطة", nextRunAt: { lte: now.toISOString() } }
  });

  for (const recurrence of due) {
    const recipients: ParsedRecipient[] = JSON.parse(recurrence.recipientsJson);
    const nextRun = nextRecurrenceRun(now, recurrence.intervalDays);
    const expired = isRecurrenceExpired(nextRun.toISOString(), recurrence.endAt);

    await prisma.$transaction(async (tx) => {
      // The cron and an open campaigns page run this at the same time: only the one that moves the schedule sends.
      const claimed = await tx.campaignRecurrence.updateMany({
        where: { id: recurrence.id, status: "نشطة", nextRunAt: recurrence.nextRunAt },
        data: {
          occurrences: { increment: 1 },
          nextRunAt: nextRun.toISOString(),
          status: expired ? "منتهية" : "نشطة",
          updatedAt: new Date().toISOString()
        }
      });
      if (!claimed.count) return;
      await spawnCampaignOccurrence(tx, {
        tenantId,
        name: recurrence.name,
        templateName: recurrence.templateName,
        language: recurrence.language,
        headerMediaDataUrl: recurrence.headerMediaDataUrl,
        recipients,
        status: "قيد الإرسال",
        recurrenceId: recurrence.id
      });
    });
  }
}

/** Meta's "too many messages" answers: stop for now and let the next run continue, instead of failing the recipients. */
const RATE_LIMIT_CODES = new Set([130429, 80007]);
/** How many sends of one tenant run at the same time. Well under Meta's per-number throughput. */
const SEND_CONCURRENCY = 8;
const activeCampaignBatches = new Set<string>();
/** A deploy sends SIGTERM and ends the server about 10 seconds later: start no new send, so the ones already out still get their result saved. */
let serverStopping = false;
process.once("SIGTERM", () => { serverStopping = true; });

export type CampaignBatchOptions = {
  /** Stop starting new sends after this moment (epoch ms): keeps a run inside the request's time limit. */
  deadlineAt?: number;
  concurrency?: number;
};

/**
 * Sends up to `batchSize` pending campaign recipients of one tenant, several at a time. It is called by the
 * protected cron endpoint (a large batch under a time limit) and by the create / send-now routes.
 */
async function processCampaignBatchUnlocked(tenantId: string, batchSize = 5, options: CampaignBatchOptions = {}) {
  await ensureSchema();

  const activeCampaigns = await prisma.campaign.findMany({ where: { tenantId, status: "قيد الإرسال" }, omit: { headerMediaDataUrl: true } });
  if (!activeCampaigns.length) return;

  const deadlineAt = options.deadlineAt ?? Number.POSITIVE_INFINITY;
  const concurrency = Math.max(1, options.concurrency ?? SEND_CONCURRENCY);
  let remainingBudget = batchSize;
  let rateLimited = false;
  const maySend = () => !rateLimited && !serverStopping && Date.now() < deadlineAt;

  for (const campaign of activeCampaigns) {
    if (remainingBudget <= 0 || !maySend()) break;

    // Settings and template are the same for every recipient of this campaign.
    const context = await loadSendContext(tenantId, campaign.templateName);
    const hasHeaderMedia = await prisma.campaign.count({ where: { id: campaign.id, headerMediaDataUrl: { not: "" } } }) > 0;
    let sawPending = false;

    while (remainingBudget > 0 && maySend()) {
      const pending = await prisma.campaignRecipient.findMany({
        where: { campaignId: campaign.id, status: "قيد الإرسال" },
        take: Math.min(remainingBudget, concurrency * 4)
      });
      if (!pending.length) break;
      sawPending = true;
      remainingBudget -= pending.length;

      // One query for the whole chunk: customers who replied STOP never get another campaign template.
      const optedOutRows = await prisma.customer.findMany({
        where: { tenantId, marketingOptOut: 1, phone: { in: pending.map((recipient) => recipient.phone) } },
        select: { phone: true }
      });
      const optedOut = new Set(optedOutRows.map((row) => row.phone));

      let cursor = 0;
      let sentNow = 0;
      const worker = async () => {
        while (cursor < pending.length && maySend()) {
          const recipient = pending[cursor++];
          const outcome = await sendToRecipient(recipient, { ...campaign, hasHeaderMedia }, tenantId, context, optedOut);
          if (outcome === "sent") sentNow += 1;
          if (outcome === "rate_limited") rateLimited = true;
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));

      // Recipients this chunk never started (deadline or rate limit) simply stay pending for the next run.
      if (sentNow > 0) {
        await prisma.campaign.update({ where: { id: campaign.id }, data: { sent: { increment: sentNow } }, select: { id: true } });
        await recordCampaignUsage(tenantId, campaign.id, campaign.name, sentNow);
      }
    }

    if (!sawPending) {
      const remainingCount = await prisma.campaignRecipient.count({ where: { campaignId: campaign.id, status: "قيد الإرسال" } });
      if (remainingCount === 0) {
        await prisma.campaign.update({
          where: { id: campaign.id },
          data: { status: "الحملة أنجزت", progress: recalcProgress(campaign.sent, campaign.total), updatedAt: new Date().toISOString() },
          select: { id: true }
        });
      }
      continue;
    }

    const updatedCampaign = await prisma.campaign.findUnique({ where: { id: campaign.id }, select: { sent: true, total: true } });
    if (updatedCampaign) {
      const stillPending = await prisma.campaignRecipient.count({
        where: { campaignId: campaign.id, status: { in: ["قيد الإرسال", "جارٍ الإرسال"] } }
      });
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: {
          progress: recalcProgress(updatedCampaign.sent, updatedCampaign.total),
          status: stillPending === 0 ? "الحملة أنجزت" : "قيد الإرسال",
          updatedAt: new Date().toISOString()
        },
        select: { id: true }
      });
    }
  }
}

export async function processCampaignBatch(tenantId: string, batchSize = 5, options: CampaignBatchOptions = {}) {
  if (activeCampaignBatches.has(tenantId)) return;
  activeCampaignBatches.add(tenantId);
  try {
    await processCampaignBatchUnlocked(tenantId, batchSize, options);
  } finally {
    activeCampaignBatches.delete(tenantId);
  }
}

/** A send that has not reported back after this long belongs to a server that stopped mid-send. */
const STUCK_SEND_MS = 10 * 60 * 1000;

/**
 * Recipients left "جارٍ الإرسال" by a server that stopped mid-send (a deploy, an instance recycled) are marked failed
 * and their reserved message credit is returned. Runs across all tenants: the campaign itself may already be finished.
 * shortcut: a stop between the claim and the credit reservation (a few ms) refunds one message never taken.
 */
export async function releaseStuckCampaignRecipients(limit = 200) {
  await ensureSchema();
  const cutoff = new Date(Date.now() - STUCK_SEND_MS).toISOString();
  const stuck = await prisma.campaignRecipient.findMany({
    where: { status: "جارٍ الإرسال", claimedAt: { lte: cutoff } },
    select: { id: true, tenantId: true, claimedAt: true },
    take: limit
  });
  let released = 0;
  for (const recipient of stuck) {
    // Claimed again by claimedAt, so a send that finishes meanwhile, or another cron run, is never refunded twice.
    const claimed = await prisma.campaignRecipient.updateMany({
      where: { id: recipient.id, status: "جارٍ الإرسال", claimedAt: recipient.claimedAt },
      data: { status: "فشل الإرسال", error: "انقطع الإرسال قبل معرفة النتيجة" }
    });
    if (claimed.count !== 1) continue;
    await adjustCampaignBalance(recipient.tenantId, 1);
    released += 1;
  }
  return { released };
}

/** Books the messages a campaign just spent on its running ledger row, so every deduction has a ledger entry. */
async function recordCampaignUsage(tenantId: string, campaignId: string, campaignName: string, messages: number) {
  const now = new Date().toISOString();
  const id = `usage-${campaignId}`;
  await prisma.campaignBalanceEntry.upsert({
    where: { id },
    create: { id, tenantId, campaignId, kind: "usage", messages: -messages, note: campaignName, createdAt: now, updatedAt: now },
    update: { messages: { decrement: messages }, updatedAt: now }
  }).catch((error) => console.error("Campaign usage ledger entry failed", error));
}

type SendOutcome = "sent" | "failed" | "skipped" | "rate_limited";

async function sendToRecipient(
  recipient: { id: string; phone: string; name: string },
  campaign: { id: string; templateName: string; language: string | null; linkTrackingEnabled: boolean | number; hasHeaderMedia: boolean },
  tenantId: string,
  context: PrefetchedSendContext,
  optedOut: Set<string>
): Promise<SendOutcome> {
  const claimed = await prisma.campaignRecipient.updateMany({
    where: { id: recipient.id, tenantId, campaignId: campaign.id, status: "قيد الإرسال" },
    data: { status: "جارٍ الإرسال", claimedAt: new Date().toISOString() }
  });
  if (claimed.count !== 1) return "skipped";

  if (optedOut.has(recipient.phone)) {
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "فشل الإرسال", error: "ألغى العميل اشتراكه من رسائل الحملات" }
    });
    return "failed";
  }

  const hasCredit = await reserveCampaignCredit(tenantId);
  if (!hasCredit) {
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "فشل الإرسال", error: "الرصيد غير كافٍ" }
    });
    return "failed";
  }

  // With link tracking on, sendWhatsAppTemplate places this recipient's tracking code either on a dynamic URL
  // button (when the template has one) or as the LAST body placeholder (any earlier one still gets their name).
  const trackingCode = campaign.linkTrackingEnabled ? randomUUID().replace(/-/g, "") : "";

  let result: Awaited<ReturnType<typeof sendWhatsAppTemplate>>;
  try {
    result = await sendWhatsAppTemplate(
      tenantId,
      recipient.phone,
      campaign.templateName,
      campaign.language || "ar",
      recipient.name,
      campaign.id,
      campaign.hasHeaderMedia,
      trackingCode,
      [],
      context
    );
  } catch {
    await adjustCampaignBalance(tenantId, 1);
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "فشل الإرسال", error: "تعذر الاتصال بمزود واتساب" }
    });
    return "failed";
  }

  if (result.ok) {
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "تم الإرسال", messageId: result.messageId, sentAt: new Date().toISOString(), error: "", trackingCode }
    });
    return "sent";
  }

  await adjustCampaignBalance(tenantId, 1);
  if ("code" in result && typeof result.code === "number" && RATE_LIMIT_CODES.has(result.code)) {
    // Meta asked us to slow down: the recipient goes back in the queue and the run stops.
    await prisma.campaignRecipient.update({ where: { id: recipient.id }, data: { status: "قيد الإرسال", error: "" } });
    return "rate_limited";
  }
  await prisma.campaignRecipient.update({
    where: { id: recipient.id },
    data: { status: "فشل الإرسال", error: result.error }
  });
  return "failed";
}
