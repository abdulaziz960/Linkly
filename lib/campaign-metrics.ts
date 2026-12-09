import type { EngagementBuckets } from "./campaign-engagement";
import { checkPhoneNumber, PHONE_REASON_LABELS } from "./phone-validation";
/**
 * Campaign numbers in one place, so the page, the table, the report and the engine agree. Everything here is pure.
 *
 * Every recipient row lands in exactly one of these places, checked in this order (the same order the campaign report
 * uses, see lib/campaign-engagement.ts), so the places always add up to the audience:
 *   1. read       - a read receipt or a tracked click: proof the customer got the message, whatever else is recorded
 *   2. failed     - we could not send it (or the customer opted out)
 *   3. pending    - still waiting in the queue
 *   4. accepted by WhatsApp and then one of: undeliverable later (failed), delivered (a delivered receipt),
 *      or "unconfirmed" - no receipt either way. Older campaigns have many of these: delivered receipts were not
 *      stored before the funnel was added, and customers who turn read receipts off never produce a read.
 * The funnel is  sent -> delivered -> read -> replied.
 */

/** The text stored on a recipient the customer had opted out of (lib/campaign-engine.ts writes it). */
export const OPT_OUT_ERROR = "ألغى العميل اشتراكه من رسائل الحملات";
export const INSUFFICIENT_BALANCE_ERROR = "الرصيد غير كافٍ";

export type RecipientStatusCount = { status: string; count: number };

export type FailureReasonKey = "unregistered" | "rejected" | "outside_window" | "insufficient_balance" | "meta_limit" | "rate_limit" | "meta_experiment" | "recipient_blocked" | "payment_issue" | "account_locked" | "other";

export type FailureReason = { key: FailureReasonKey; count: number };

export type CampaignStats = {
  /** The same five states the campaign's report window shows (filled by lib/campaign-stats.ts). */
  buckets?: EngagementBuckets;
  total: number;
  /** Accepted by WhatsApp. */
  sent: number;
  /** Confirmed by a delivered or read receipt. */
  delivered: number;
  read: number;
  replied: number;
  /** Accepted by WhatsApp with no delivered, read or failed receipt: most likely delivered, but not confirmed. */
  unconfirmed: number;
  /** Clicked a link/button or wrote back (the "تفاعل" group). */
  interacted: number;
  /** Opted out after this campaign went out. */
  unsubscribed: number;
  /** Failed at send time, plus accepted-then-undeliverable. Opt-outs are not counted here. */
  failed: number;
  optedOut: number;
  /** Still waiting in the queue (including the ones being sent right now). */
  pending: number;
  /** sent / total as a percentage with one decimal, never rounded up to 100 unless every recipient was sent. */
  sendRate: number;
  /** Nothing is waiting any more: sent + failed + optedOut = total. */
  complete: boolean;
  failureReasons: FailureReason[];
};

export type CampaignStatsInput = {
  /** The audience size stored on the campaign: only used when there are no recipient rows to count. */
  total: number;
  /** Recipient rows per status, NOT counting the rows that already proved receipt (read or clicked). */
  statusCounts: RecipientStatusCount[];
  /** Rows with a read receipt or a click, whatever their status. */
  readCount?: number;
  /** Of the accepted rows with no read proof: how many have a delivered receipt, and how many were reported undeliverable. */
  deliveredCount?: number;
  interactedCount?: number;
  unsubscribedCount?: number;
  deliveryFailedCount?: number;
  /** Rows the customer replied to. */
  repliedCount?: number;
  /** Failed rows' stored error text (rows without a read proof), with how many rows carry it. */
  failureErrors?: Array<{ error: string; count: number }>;
  /** The reason WhatsApp gave later for the accepted rows it then reported undeliverable, with how many rows carry it. */
  deliveryFailureErrors?: Array<{ error: string; count: number }>;
};

export const STATUS_PENDING = "قيد الإرسال";
export const STATUS_SENDING = "جارٍ الإرسال";
export const STATUS_SENT = "تم الإرسال";
export const STATUS_FAILED = "فشل الإرسال";

/** Percentage with one decimal, rounded DOWN so 2,774 of 2,781 reads 99.7% and never 100%. */
export function formatRate(part: number, whole: number): number {
  if (!whole || whole < 0 || part <= 0) return 0;
  if (part >= whole) return 100;
  return Math.floor((part / whole) * 1000) / 10;
}

export function classifyFailure(error: string): FailureReasonKey {
  const text = error.trim();
  if (!text) return "other";
  if (text === INSUFFICIENT_BALANCE_ERROR || /غير كاف|insufficient/i.test(text)) return "insufficient_balance";
  // Meta locked the WhatsApp Business account itself (verification, policy or security review): nothing sends until it is reviewed.
  if (/\b131031\b|account (has been )?locked/i.test(text)) return "account_locked";
  // Meta refuses to deliver while the WhatsApp account's payment method is missing, declined or over its limit.
  if (/\b131042\b|payment (issue|method)|طريقة الدفع/i.test(text)) return "payment_issue";
  if (/\b130429\b|\b131056\b/.test(text)) return "rate_limit";
  if (/\b130472\b/.test(text)) return "meta_experiment";
  if (/\b131051\b/.test(text)) return "rejected";
  if (/131026|not (a )?whatsapp|undeliverable|not registered|غير مسجل/i.test(text)) return "unregistered";
  if (/131047|24 hours|re-?engagement|outside.*window|خارج/i.test(text)) return "outside_window";
  if (/131049|ecosystem|healthy|limit.*marketing|marketing.*limit/i.test(text)) return "meta_limit";
  if (/rate.?limit|too many|throughput/i.test(text)) return "rate_limit";
  if (/131050|stopped|blocked|opted|unsubscri|حظر|ألغى/i.test(text)) return "recipient_blocked";
  if (/reject|invalid|131008|131009|132\d{3}|unsupported|مرفوض/i.test(text)) return "rejected";
  return "other";
}

/** What to tell the customer-facing team about one number that did not get the message: plain words, [ar, en]. */
export const FAILURE_DETAIL: Record<FailureReasonKey, [string, string]> = {
  unregistered: ["الرقم ما عليه واتساب", "This number is not on WhatsApp"],
  rejected: ["الرقم أو الرسالة غير صالحة (رفضها واتساب)", "WhatsApp rejected the number or message"],
  outside_window: ["خارج نافذة 24 ساعة - يحتاج قالب معتمد", "Outside the 24-hour window - needs an approved template"],
  insufficient_balance: ["الرصيد غير كافٍ وقت الإرسال", "Not enough balance at send time"],
  meta_limit: ["واتساب منع الإرسال لهذا الرقم (حد الرسائل التسويقية)", "WhatsApp held the message (marketing limit)"],
  rate_limit: ["تجاوز حد سرعة الإرسال؛ انتظر قبل إعادة المحاولة", "Sending rate exceeded; wait before retrying"],
  meta_experiment: ["Meta أوقفت التسويق لهذا المستلم ضمن اختباراتها؛ تجنب تكرار المحاولة", "Meta withheld marketing for this recipient in an experiment; avoid repeated retries"],
  recipient_blocked: ["الرقم لا يستقبل رسائل الأعمال (أوقفها أو حظر الرقم)", "The number does not receive business messages (turned off or blocked)"],
  payment_issue: ["مشكلة في الدفع بحساب واتساب لدى ميتا - أضف أو حدّث طريقة الدفع", "WhatsApp account payment problem - add or update the payment method in Meta"],
  account_locked: ["حساب واتساب للأعمال مقفل من ميتا. افتح Business Support Home في Meta Business Suite لمعرفة السبب وطلب المراجعة؛ يرجع الإرسال تلقائيًا بعد فك القفل", "Your WhatsApp Business account is locked by Meta. Open Business Support Home in Meta Business Suite to see why and request a review; sending resumes automatically once it is unlocked"],
  other: ["تعذر الإرسال لسبب آخر", "Could not be sent for another reason"]
};

/**
 * One number's reason for not being messaged. The number itself is checked first (incomplete or too long is the
 * most common cause and is certain), then what WhatsApp or the send reported.
 */
export function describeFailure(error: string, phone: string): { text: [string, string]; key: FailureReasonKey | "optedOut" | "badNumber" } {
  const check = checkPhoneNumber(phone);
  if (!check.ok) return { text: PHONE_REASON_LABELS[check.reason], key: "badNumber" };
  if (error === OPT_OUT_ERROR) return { text: ["العميل ألغى اشتراكه من الرسائل التسويقية", "The customer unsubscribed from marketing messages"], key: "optedOut" };
  const key = classifyFailure(error);
  const code = error.match(/\b(13\d{4})\b/)?.[1];
  // An unrecognised reason shows WhatsApp's own words: "another reason" alone gives the team nothing to act on.
  if (key === "other" && error.trim()) {
    const said = error.trim().slice(0, 200);
    return { text: [`تعذر الإرسال، رد واتساب: ${said}`, `Could not be sent, WhatsApp said: ${said}`], key };
  }
  const detail = FAILURE_DETAIL[key];
  return { text: code ? [`${detail[0]} (Meta #${code})`, `${detail[1]} (Meta #${code})`] : detail, key };
}

export function groupFailureReasons(errors: Array<{ error: string; count: number }>): FailureReason[] {
  const totals = new Map<FailureReasonKey, number>();
  for (const { error, count } of errors) {
    if (error === OPT_OUT_ERROR) continue;
    const key = classifyFailure(error);
    totals.set(key, (totals.get(key) ?? 0) + count);
  }
  return [...totals.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
}

export function computeCampaignStats(input: CampaignStatsInput): CampaignStats {
  const byStatus = new Map<string, number>();
  for (const { status, count } of input.statusCounts) byStatus.set(status, (byStatus.get(status) ?? 0) + count);

  const read = Math.max(0, input.readCount ?? 0);
  const acceptedUnread = byStatus.get(STATUS_SENT) ?? 0;
  const pending = (byStatus.get(STATUS_PENDING) ?? 0) + (byStatus.get(STATUS_SENDING) ?? 0);
  const failedRows = byStatus.get(STATUS_FAILED) ?? 0;

  const failureErrors = input.failureErrors ?? [];
  const optedOut = Math.min(failedRows, failureErrors.filter((item) => item.error === OPT_OUT_ERROR).reduce((sum, item) => sum + item.count, 0));
  const sendFailed = failedRows - optedOut;
  const failedAfterAccept = Math.min(acceptedUnread, Math.max(0, input.deliveryFailedCount ?? 0));
  const deliveredUnread = Math.min(acceptedUnread - failedAfterAccept, Math.max(0, input.deliveredCount ?? 0));
  const unconfirmed = acceptedUnread - failedAfterAccept - deliveredUnread;

  // Why they failed comes from what WhatsApp or the send itself said, never guessed: an undeliverable message the
  // customer's settings caused and one WhatsApp held back are different things.
  const reasonTotals = new Map<FailureReasonKey, number>();
  for (const reason of groupFailureReasons(failureErrors)) reasonTotals.set(reason.key, (reasonTotals.get(reason.key) ?? 0) + reason.count);
  let explained = 0;
  for (const reason of groupFailureReasons(input.deliveryFailureErrors ?? [])) {
    reasonTotals.set(reason.key, (reasonTotals.get(reason.key) ?? 0) + reason.count);
    explained += reason.count;
  }
  // Rows flagged undeliverable with no reason recorded at all.
  if (failedAfterAccept > explained) reasonTotals.set("other", (reasonTotals.get("other") ?? 0) + (failedAfterAccept - explained));
  const reasons = [...reasonTotals.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);

  const rows = read + acceptedUnread + pending + failedRows;
  // The recipient rows are the truth. The stored audience size can be off (a counter that drifted, rows removed later).
  const total = rows > 0 ? rows : Math.max(0, input.total);
  const sent = read + acceptedUnread;
  return {
    total,
    sent,
    delivered: read + deliveredUnread,
    read,
    replied: Math.min(sent, Math.max(0, input.repliedCount ?? 0)),
    unconfirmed,
    failed: sendFailed + failedAfterAccept,
    interacted: Math.min(sent, Math.max(Math.max(0, input.repliedCount ?? 0), input.interactedCount ?? 0)),
    unsubscribed: Math.min(sent, Math.max(0, input.unsubscribedCount ?? 0)),
    optedOut,
    pending,
    sendRate: formatRate(sent, total),
    complete: pending === 0 && total > 0,
    failureReasons: reasons
  };
}

/** Adds campaigns' stats together for the cards at the top of the page. */
export function sumCampaignStats(all: CampaignStats[]): CampaignStats {
  const sum = all.reduce(
    (acc, stats) => ({
      total: acc.total + stats.total,
      sent: acc.sent + stats.sent,
      delivered: acc.delivered + stats.delivered,
      read: acc.read + stats.read,
      replied: acc.replied + stats.replied,
      unconfirmed: acc.unconfirmed + stats.unconfirmed,
      interacted: acc.interacted + stats.interacted,
      unsubscribed: acc.unsubscribed + stats.unsubscribed,
      failed: acc.failed + stats.failed,
      optedOut: acc.optedOut + stats.optedOut,
      pending: acc.pending + stats.pending
    }),
    { total: 0, sent: 0, delivered: 0, read: 0, replied: 0, interacted: 0, unsubscribed: 0, unconfirmed: 0, failed: 0, optedOut: 0, pending: 0 }
  );
  const reasonTotals = new Map<FailureReasonKey, number>();
  for (const stats of all) for (const reason of stats.failureReasons) reasonTotals.set(reason.key, (reasonTotals.get(reason.key) ?? 0) + reason.count);
  return {
    ...sum,
    sendRate: formatRate(sum.sent, sum.total),
    complete: sum.pending === 0 && sum.total > 0,
    failureReasons: [...reasonTotals.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count)
  };
}

/**
 * What one sent message costs, in riyals: the average of what the workspace actually paid per message across its
 * completed top-ups, so a campaign's cost follows the volume tier it bought. Falls back to the given default.
 */
export function effectiveMessageRate(payments: Array<{ messages: number; amount: number; status: string }>, fallback: number): number {
  const completed = payments.filter((payment) => payment.status === "مكتمل" && payment.messages > 0 && payment.amount > 0);
  const messages = completed.reduce((sum, payment) => sum + payment.messages, 0);
  const amount = completed.reduce((sum, payment) => sum + payment.amount, 0);
  return messages > 0 ? amount / messages : fallback;
}

export function campaignCost(sent: number, rate: number): number {
  return Math.round(sent * rate * 100) / 100;
}

/** Completion is the end of processing, not proof that messages were sent or delivered. */
export function campaignOutcomePresentation(status: string, stats: Pick<CampaignStats, "sent" | "failed" | "pending" | "optedOut">): { label: [string, string]; tone: "ok" | "warn" | "off" } {
  if (status === "ملغاة") return { label: ["ملغاة", "Cancelled"], tone: "off" };
  if (status === "مؤرشفة") return { label: ["مؤرشفة", "Archived"], tone: "off" };
  if (status === "مجدولة") return { label: ["مجدولة", "Scheduled"], tone: "warn" };
  if (status === "قيد الإرسال") return { label: ["قيد الإرسال", "Sending"], tone: "warn" };
  if (status !== "الحملة أنجزت") return { label: [status, status], tone: "warn" };
  if (stats.pending > 0) return { label: ["تحتاج مراجعة", "Needs review"], tone: "warn" };
  if (stats.sent === 0) return stats.failed > 0
    ? { label: ["فشل الإرسال", "Sending failed"], tone: "off" }
    : { label: ["انتهت دون إرسال", "Finished without sending"], tone: "off" };
  if (stats.failed > 0) return { label: ["انتهت مع إخفاقات", "Finished with failures"], tone: "warn" };
  if (stats.optedOut > 0) return { label: ["انتهت مع مستلمين مستبعدين", "Finished with excluded recipients"], tone: "warn" };
  return { label: ["تم الإرسال بنجاح", "Sent successfully"], tone: "ok" };
}

/** A delivery error that the account owner can fix in Meta, in plain words; null for everything else (the raw error is shown). */
export function accountFailureText(error: string): [string, string] | null {
  const key = classifyFailure(error);
  return key === "account_locked" || key === "payment_issue" ? FAILURE_DETAIL[key] : null;
}
