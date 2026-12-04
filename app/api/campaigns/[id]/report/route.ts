import { getCurrentUser } from "../../../../../lib/auth";
import { userHasViewPermission } from "../../../../../lib/permissions-server";
import { prisma } from "../../../../../lib/prisma";
import { loadOptOutMap, recipientUnsubscribed } from "../../../../../lib/segments";
import { jsonError, jsonOk } from "../../../_utils/json";

type RouteContext = { params: Promise<{ id: string }> };

export const runtime = "nodejs";

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (!(await userHasViewPermission(user, "campaigns"))) return jsonError("لا تملك صلاحية الوصول لهذه الميزة", 403);

  const campaign = await prisma.campaign.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!campaign) return jsonError("الحملة غير موجودة", 404);

  const recipients = await prisma.campaignRecipient.findMany({
    where: { campaignId: id, tenantId: user.tenantId },
    orderBy: { createdAt: "asc" }
  });

  const optOuts = await loadOptOutMap(user.tenantId);

  // Batched in one query rather than per-recipient, then grouped in memory -
  // most recipients never clicked at all, so this is typically small even
  // for a large campaign.
  const ids = recipients.map((recipient) => recipient.id);
  const clicks = [];
  // In slices: one query cannot carry a very large campaign's whole id list.
  for (let start = 0; start < ids.length; start += 5000) {
    clicks.push(...await prisma.campaignRecipientClick.findMany({ where: { recipientId: { in: ids.slice(start, start + 5000) } }, orderBy: { clickedAt: "asc" } }));
  }
  const clicksByRecipientId = new Map<string, string[]>();
  for (const click of clicks) {
    const list = clicksByRecipientId.get(click.recipientId);
    if (list) list.push(click.clickedAt);
    else clicksByRecipientId.set(click.recipientId, [click.clickedAt]);
  }

  return jsonOk({
    linkTrackingEnabled: Boolean(campaign.linkTrackingEnabled),
    recipients: recipients.map((recipient) => ({
      phone: recipient.phone,
      name: recipient.name,
      status: recipient.status,
      // The send error, or the reason WhatsApp gave later when it reported the message as undelivered.
      error: recipient.error || recipient.deliveryError,
      date: recipient.sentAt || recipient.createdAt,
      readAt: recipient.readAt,
      repliedAt: recipient.repliedAt,
      unsubscribed: Boolean(recipient.sentAt) && recipientUnsubscribed(optOuts, recipient.phone, recipient.sentAt),
      clickedAt: recipient.clickedAt,
      clickCount: recipient.clickCount,
      // Empty for a click that happened before this log existed, even if
      // clickCount is > 0 for it - only ever backfilled going forward.
      clicks: clicksByRecipientId.get(recipient.id) || [],
      deliveryFailed: recipient.deliveryFailed
    }))
  });
}
