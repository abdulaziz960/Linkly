import { prisma } from "./prisma";
import { STATUS_SENT } from "./campaign-metrics";
import { billingTenantFor } from "./workspaces/store";

/**
 * Meta charges a message only when it is delivered. A campaign message it accepted and later reported as failed gives its
 * credit back to the workspace; if a delivered receipt arrives for it after all, the credit is taken again. One row per
 * WhatsApp message id keeps each of the two from happening twice.
 */

let tableReady: Promise<void> | null = null;
export function ensureRefundTable() {
  tableReady ??= prisma
    .$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_credit_refunds (
      message_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      campaign_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      reversed_at TEXT NOT NULL DEFAULT ''
    )`)
    .then(() => undefined)
    .catch((error) => {
      tableReady = null;
      throw error;
    });
  return tableReady;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** The refunds of one campaign have their own running ledger row, so every movement of the balance has an entry. */
async function bookRefund(tx: Tx, tenantId: string, campaignId: string, delta: number) {
  const campaign = await tx.campaign.findUnique({ where: { id: campaignId }, select: { name: true } });
  const id = `refund-${campaignId}`;
  const now = new Date().toISOString();
  await tx.campaignBalanceEntry.upsert({
    where: { id },
    create: { id, tenantId, campaignId, kind: "refund", messages: delta, note: campaign?.name ?? "", createdAt: now, updatedAt: now },
    update: { messages: { increment: delta }, updatedAt: now }
  });
}

/**
 * Stamps WhatsApp's later "failed" answer on the campaign recipient, and returns the credit when this is the first such
 * answer for a message nothing shows was received. `billable` is Meta saying it charges for it anyway.
 */
export async function markCampaignDeliveryFailed(tenantId: string, messageId: string, error: string, billable = false) {
  await ensureRefundTable();
  const billing = await billingTenantFor(tenantId);
  await prisma.$transaction(async (tx) => {
    const first = { messageId, tenantId, status: STATUS_SENT, deliveryFailed: 0, deliveredAt: "", readAt: "", clickedAt: "", repliedAt: "" };
    const target = await tx.campaignRecipient.findFirst({ where: first, select: { campaignId: true } });
    const turned = target ? (await tx.campaignRecipient.updateMany({ where: first, data: { deliveryFailed: 1, deliveryError: error } })).count : 0;
    await tx.campaignRecipient.updateMany({ where: { messageId, tenantId }, data: { deliveryFailed: 1, deliveryError: error } });
    if (!target || !turned || billable) return;
    const seen = await tx.$queryRaw<Array<{ message_id: string }>>`SELECT message_id FROM campaign_credit_refunds WHERE message_id = ${messageId}`;
    if (seen.length) return;
    await tx.$executeRaw`INSERT INTO campaign_credit_refunds (message_id, tenant_id, campaign_id, created_at, reversed_at) VALUES (${messageId}, ${tenantId}, ${target.campaignId}, ${new Date().toISOString()}, '')`;
    await tx.campaignBalance.updateMany({ where: { tenantId: billing }, data: { balance: { increment: 1 }, updatedAt: new Date().toISOString() } });
    await bookRefund(tx, tenantId, target.campaignId, 1);
  });
}

/** A delivered or read receipt for a refunded message: it did arrive, so its credit is taken again (never below zero). */
export async function reverseCampaignRefund(tenantId: string, messageId: string) {
  await ensureRefundTable();
  const open = await prisma.$queryRaw<Array<{ campaign_id: string }>>`SELECT campaign_id FROM campaign_credit_refunds WHERE message_id = ${messageId} AND tenant_id = ${tenantId} AND reversed_at = ''`;
  if (!open.length) return;
  const billing = await billingTenantFor(tenantId);
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.$executeRaw`UPDATE campaign_credit_refunds SET reversed_at = ${new Date().toISOString()} WHERE message_id = ${messageId} AND reversed_at = ''`;
    if (claimed !== 1) return;
    const taken = await tx.campaignBalance.updateMany({ where: { tenantId: billing, balance: { gte: 1 } }, data: { balance: { decrement: 1 }, updatedAt: new Date().toISOString() } });
    if (taken.count === 1) await bookRefund(tx, tenantId, open[0]!.campaign_id, -1);
  });
}

/** Per campaign, how many of its current messages had their credit returned: they cost the workspace nothing. */
export async function refundedMessagesByCampaign(tenantId: string): Promise<Map<string, number>> {
  await ensureRefundTable();
  const rows = await prisma.$queryRaw<Array<{ campaign_id: string; n: unknown }>>`
    SELECT r.campaign_id AS campaign_id, COUNT(*) AS n
    FROM campaign_credit_refunds f
    JOIN campaign_recipients r ON r.message_id = f.message_id AND r.tenant_id = f.tenant_id
    WHERE f.tenant_id = ${tenantId} AND f.reversed_at = ''
    GROUP BY r.campaign_id`;
  return new Map(rows.map((row) => [row.campaign_id, Number(row.n)]));
}
