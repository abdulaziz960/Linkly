import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { getCampaignBalance, processCampaignBatch } from "../../../../../lib/campaign-engine";
import { campaignLinkTrackingIssue } from "../../../../../lib/campaign-validation";
import { STATUS_PENDING, STATUS_SENDING, type FailureReasonKey } from "../../../../../lib/campaign-metrics";
import { countByReason, missedRecipients, requeueByReason } from "../../../../../lib/campaign-resend";
import { RESEND_BATCH_SIZES, RESENDABLE_REASONS } from "../../../../../lib/campaign-resend-reasons";
import { userHasViewPermission } from "../../../../../lib/permissions-server";
import { prisma } from "../../../../../lib/prisma";
import { jsonError, jsonOk } from "../../../_utils/json";

type RouteContext = { params: Promise<{ id: string }> };

export const runtime = "nodejs";

async function ownCampaign(context: RouteContext) {
  const { id } = await context.params;
  const user = await getCurrentUser();
  if (!user) return { error: jsonError("يلزم تسجيل الدخول", 401) };
  if (!(await userHasViewPermission(user, "campaigns"))) return { error: jsonError("لا تملك صلاحية الوصول لهذه الميزة", 403) };
  const campaign = await prisma.campaign.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!campaign) return { error: jsonError("الحملة غير موجودة", 404) };
  return { user, campaign };
}

/** How many numbers did not get this campaign, by reason, and the message credit left. */
export async function GET(_request: NextRequest, context: RouteContext) {
  const found = await ownCampaign(context);
  if (found.error) return found.error;
  const { user, campaign } = found;
  return jsonOk({ reasons: countByReason(await missedRecipients(user.tenantId, campaign.id)), balance: await getCampaignBalance(user.tenantId) });
}

export async function POST(request: NextRequest, context: RouteContext) {
  const found = await ownCampaign(context);
  if (found.error) return found.error;
  const { user, campaign } = found;
  const body = await request.json().catch(() => null) as { reasons?: unknown; limit?: unknown } | null;
  const reasons = (Array.isArray(body?.reasons) ? body.reasons : []).filter((reason): reason is FailureReasonKey => RESENDABLE_REASONS.includes(reason as FailureReasonKey));
  if (!reasons.length) return jsonError("اختر سببًا واحدًا على الأقل");
  const limit = Number(body?.limit ?? 0);
  if (!(RESEND_BATCH_SIZES as readonly number[]).includes(limit)) return jsonError("حجم الدفعة غير صحيح");

  if (campaign.status === "قيد الإرسال" || campaign.status === "مجدولة") return jsonError("انتظر حتى ينتهي إرسال الحملة", 409);
  // Sending the campaign again would also send whatever is still waiting in it.
  const waiting = await prisma.campaignRecipient.count({ where: { campaignId: campaign.id, tenantId: user.tenantId, status: { in: [STATUS_PENDING, STATUS_SENDING] } } });
  if (waiting) return jsonError("في الحملة أرقام لم تُرسل بعد. استأنفها أولًا ثم أعد الإرسال.", 409);
  const template = await prisma.template.findFirst({ where: { tenantId: user.tenantId, name: campaign.templateName, status: "معتمد" } });
  if (!template) return jsonError("قالب الحملة غير موجود أو غير معتمد من Meta", 400);
  const trackingIssue = campaignLinkTrackingIssue(template, { enabled: Boolean(campaign.linkTrackingEnabled), destinationUrl: campaign.destinationUrl });
  if (trackingIssue) return jsonError(trackingIssue.ar, 400);
  if (await getCampaignBalance(user.tenantId) < 1) return jsonError("رصيد الرسائل صفر. اشحن الرصيد أولًا.", 400);

  const queued = await requeueByReason(user.tenantId, campaign.id, reasons, limit);
  if (!queued) return jsonError("لا توجد أرقام بهذه الأسباب", 400);
  await prisma.campaign.update({ where: { id: campaign.id }, data: { status: "قيد الإرسال", scheduledAt: "", updatedAt: new Date().toISOString() } });
  processCampaignBatch(user.tenantId, 300, { deadlineAt: Date.now() + 50_000 }).catch((error) => console.error("Campaign resend batch failed", error));
  return jsonOk({ queued });
}
