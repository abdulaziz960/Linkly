import { prisma } from "./prisma";
import { engagementBucketFor, type EngagementBuckets } from "./campaign-engagement";
import { loadOptOutMap, recipientUnsubscribed } from "./segments";
import { normalizeWhatsAppPhone } from "./whatsapp-inbox";
import { refundedMessagesByCampaign } from "./campaign-refunds";
import { campaignCost, computeCampaignStats, effectiveMessageRate, STATUS_FAILED, STATUS_SENT, type CampaignStats } from "./campaign-metrics";

/** What one message costs when the workspace has no completed top-up yet: the standard small-volume price. */
export const DEFAULT_MESSAGE_RATE = 0.03;

type FunnelRow = { campaign_id: string; read_n: unknown; delivered_n: unknown; failed_after_n: unknown; replied_n: unknown; interacted_n: unknown; b_clicked: unknown; b_opened: unknown; b_not_received: unknown; b_not_opened: unknown; first_sent: string | null };

/**
 * The real numbers of every campaign of a workspace, read from its recipient rows (not from the running counters
 * on the campaign, which can drift): one grouped query per question, whatever the number of campaigns.
 */
export async function loadCampaignStats(tenantId: string, campaigns: Array<{ id: string; total: number }>): Promise<Map<string, { stats: CampaignStats; cost: number; firstSentAt: string }>> {
  const result = new Map<string, { stats: CampaignStats; cost: number; firstSentAt: string }>();
  if (!campaigns.length) return result;

  // "Read" rows (a read receipt or a click) are counted first and separately; every other count leaves them out,
  // the same order of checks the campaign report uses, so the numbers on both always agree.
  const unread = { readAt: "", clickedAt: "" };
  const [groups, funnelRows, payments, optOutAtByPhone, refunded] = await Promise.all([
    prisma.campaignRecipient.groupBy({ by: ["campaignId", "status", "error", "deliveryFailed", "deliveryError"], where: { tenantId, ...unread }, _count: { _all: true } }),
    prisma.$queryRaw<FunnelRow[]>`
      SELECT campaign_id,
        SUM(CASE WHEN read_at <> '' OR clicked_at <> '' THEN 1 ELSE 0 END) AS read_n,
        SUM(CASE WHEN read_at = '' AND clicked_at = '' AND status = 'تم الإرسال' AND delivery_failed = 0 AND delivered_at <> '' THEN 1 ELSE 0 END) AS delivered_n,
        SUM(CASE WHEN read_at = '' AND clicked_at = '' AND status = 'تم الإرسال' AND delivery_failed = 1 THEN 1 ELSE 0 END) AS failed_after_n,
        SUM(CASE WHEN replied_at <> '' THEN 1 ELSE 0 END) AS replied_n,
        SUM(CASE WHEN replied_at <> '' OR clicked_at <> '' THEN 1 ELSE 0 END) AS interacted_n,
        SUM(CASE WHEN clicked_at <> '' OR replied_at <> '' THEN 1 ELSE 0 END) AS b_clicked,
        SUM(CASE WHEN clicked_at = '' AND replied_at = '' AND read_at <> '' THEN 1 ELSE 0 END) AS b_opened,
        SUM(CASE WHEN clicked_at = '' AND replied_at = '' AND read_at = '' AND (status = 'فشل الإرسال' OR (status = 'تم الإرسال' AND delivery_failed = 1)) THEN 1 ELSE 0 END) AS b_not_received,
        SUM(CASE WHEN clicked_at = '' AND replied_at = '' AND read_at = '' AND status = 'تم الإرسال' AND delivery_failed = 0 THEN 1 ELSE 0 END) AS b_not_opened,
        MIN(CASE WHEN sent_at <> '' THEN sent_at END) AS first_sent
      FROM campaign_recipients
      WHERE tenant_id = ${tenantId}
      GROUP BY campaign_id`,
    prisma.campaignPayment.findMany({ where: { tenantId }, select: { messages: true, amount: true, status: true } }),
    loadOptOutMap(tenantId),
    refundedMessagesByCampaign(tenantId)
  ]);

  // Opt-outs attributed to a campaign: the customer left at/after that campaign's send. In the five states opting out wins,
  // so such a number is taken out of the state it would otherwise be in.
  const unsubscribedByCampaign = new Map<string, number>();
  const leftBuckets = new Map<string, EngagementBuckets>();
  if (optOutAtByPhone.size) {
    // The stored numbers are in any format, so they are compared after normalizing: only the numbers first, then the rows of those who left.
    const numbers = await prisma.campaignRecipient.groupBy({ by: ["phone"], where: { tenantId, sentAt: { not: "" } } });
    const left = numbers.map((row) => row.phone).filter((phone) => optOutAtByPhone.has(normalizeWhatsAppPhone(phone)));
    // Unsent rows are skipped below, not here: with a "not" filter Prisma cannot split a list too long for one query, and fails.
    const rows = await prisma.campaignRecipient.findMany({ where: { tenantId, phone: { in: left } }, select: { campaignId: true, phone: true, sentAt: true, status: true, readAt: true, clickedAt: true, repliedAt: true, deliveryFailed: true } });
    for (const recipient of rows) {
      if (!recipient.sentAt || !recipientUnsubscribed(optOutAtByPhone, recipient.phone, recipient.sentAt)) continue;
      unsubscribedByCampaign.set(recipient.campaignId, (unsubscribedByCampaign.get(recipient.campaignId) ?? 0) + 1);
      const was = engagementBucketFor(recipient);
      if (!was) continue;
      const taken = leftBuckets.get(recipient.campaignId) ?? { notReceived: 0, notOpened: 0, opened: 0, clicked: 0, unsubscribed: 0 };
      taken[was] += 1;
      leftBuckets.set(recipient.campaignId, taken);
    }
  }

  const rate = effectiveMessageRate(payments, DEFAULT_MESSAGE_RATE);
  const funnel = new Map(funnelRows.map((row) => [row.campaign_id, row]));

  for (const campaign of campaigns) {
    const row = funnel.get(campaign.id);
    const mine = groups.filter((group) => group.campaignId === campaign.id);
    const stats = computeCampaignStats({
      total: campaign.total,
      statusCounts: mine.map((group) => ({ status: group.status, count: group._count._all })),
      failureErrors: mine.filter((group) => group.status === STATUS_FAILED).map((group) => ({ error: group.error, count: group._count._all })),
      deliveryFailureErrors: mine.filter((group) => group.status === STATUS_SENT && group.deliveryFailed === 1).map((group) => ({ error: group.deliveryError, count: group._count._all })),
      readCount: Number(row?.read_n ?? 0),
      deliveredCount: Number(row?.delivered_n ?? 0),
      deliveryFailedCount: Number(row?.failed_after_n ?? 0),
      repliedCount: Number(row?.replied_n ?? 0),
      interactedCount: Number(row?.interacted_n ?? 0),
      unsubscribedCount: unsubscribedByCampaign.get(campaign.id) ?? 0
    });
    const taken = leftBuckets.get(campaign.id);
    stats.buckets = {
      notReceived: Number(row?.b_not_received ?? 0) - (taken?.notReceived ?? 0),
      notOpened: Number(row?.b_not_opened ?? 0) - (taken?.notOpened ?? 0),
      opened: Number(row?.b_opened ?? 0) - (taken?.opened ?? 0),
      clicked: Number(row?.b_clicked ?? 0) - (taken?.clicked ?? 0),
      unsubscribed: taken ? taken.notReceived + taken.notOpened + taken.opened + taken.clicked : 0
    };
    result.set(campaign.id, { stats, cost: campaignCost(Math.max(0, stats.sent - (refunded.get(campaign.id) ?? 0)), rate), firstSentAt: row?.first_sent ?? "" });
  }
  return result;
}
