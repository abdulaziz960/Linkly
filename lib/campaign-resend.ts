import { prisma } from "./prisma";
import { classifyFailure, formatRate, OPT_OUT_ERROR, STATUS_FAILED, STATUS_PENDING, STATUS_SENT, type FailureReasonKey } from "./campaign-metrics";
import { RESENDABLE_REASONS } from "./campaign-resend-reasons";
import { loadOptOutMap } from "./segments";
import { normalizeWhatsAppPhone } from "./whatsapp-inbox";

/** A number that did not get the campaign. `late`: WhatsApp accepted the message and only afterwards said it never arrived. */
type Missed = { id: string; reason: FailureReasonKey; late: boolean };

const CHUNK = 500;

/**
 * Both kinds of failure - refused at send time, and accepted then reported undelivered - except numbers that proved they
 * got it (read, clicked or replied) and customers who opted out.
 */
export async function missedRecipients(tenantId: string, campaignId: string): Promise<Missed[]> {
  const [rows, optedOut] = await Promise.all([
    prisma.campaignRecipient.findMany({
      where: { tenantId, campaignId, readAt: "", clickedAt: "", repliedAt: "", OR: [{ status: STATUS_FAILED }, { status: STATUS_SENT, deliveryFailed: 1 }] },
      orderBy: { createdAt: "asc" },
      select: { id: true, phone: true, status: true, error: true, deliveryError: true }
    }),
    loadOptOutMap(tenantId)
  ]);
  return rows
    .filter((row) => row.error !== OPT_OUT_ERROR && !optedOut.has(normalizeWhatsAppPhone(row.phone) || ""))
    .map((row) => {
      const late = row.status === STATUS_SENT;
      return { id: row.id, late, reason: classifyFailure(late ? row.deliveryError : row.error) };
    });
}

export function countByReason(missed: Array<{ reason: FailureReasonKey }>) {
  const totals = new Map<FailureReasonKey, number>();
  for (const item of missed) totals.set(item.reason, (totals.get(item.reason) ?? 0) + 1);
  return [...totals.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
}

/**
 * Puts the numbers that failed for the chosen reasons back in the queue, at most `limit` of them (0 = all). A message
 * WhatsApp had accepted was counted as sent, so it leaves that count until it goes out again.
 */
export async function requeueByReason(tenantId: string, campaignId: string, reasons: FailureReasonKey[], limit = 0): Promise<number> {
  const wanted = new Set(reasons.filter((reason) => RESENDABLE_REASONS.includes(reason)));
  const matching = (await missedRecipients(tenantId, campaignId)).filter((item) => wanted.has(item.reason));
  const chosen = limit > 0 ? matching.slice(0, limit) : matching;
  if (!chosen.length) return 0;

  const fresh = { status: STATUS_PENDING, error: "", deliveryError: "", deliveryFailed: 0, messageId: "", sentAt: "", deliveredAt: "" };
  let queued = 0;
  for (let start = 0; start < chosen.length; start += CHUNK) {
    const slice = chosen.slice(start, start + CHUNK);
    const lateIds = slice.filter((item) => item.late).map((item) => item.id);
    const earlyIds = slice.filter((item) => !item.late).map((item) => item.id);
    queued += await prisma.$transaction(async (tx) => {
      // The state is checked again in the update itself, so a second press never counts a row twice.
      const late = await tx.campaignRecipient.updateMany({ where: { tenantId, campaignId, id: { in: lateIds }, status: STATUS_SENT, deliveryFailed: 1 }, data: fresh });
      const early = await tx.campaignRecipient.updateMany({ where: { tenantId, campaignId, id: { in: earlyIds }, status: STATUS_FAILED }, data: fresh });
      if (late.count) {
        const campaign = await tx.campaign.update({ where: { id: campaignId }, data: { sent: { decrement: late.count } } });
        await tx.campaign.update({ where: { id: campaignId }, data: { sent: Math.max(0, campaign.sent), progress: `${formatRate(Math.max(0, campaign.sent), campaign.total)}%` } });
      }
      return late.count + early.count;
    });
  }
  return queued;
}
