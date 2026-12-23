import { NextRequest } from "next/server";
import { actingUserForConversation, clearCrossAssignment } from "../../../../lib/workspaces/acting";
import { notifyStageChange } from "../../../../lib/tiktok-events";
import { getCurrentUser } from "../../../../lib/auth";
import { prisma } from "../../../../lib/prisma";
import { runAutomations } from "../../../../lib/automation-engine";
import { requestRatingIfNeeded } from "../../../../lib/conversation-rating";
import { enqueueConversationSummary } from "../../../../lib/conversation-insights";
import { triggerWebhookEvent } from "../../../../lib/webhooks";
import { logAdminAction, getTenantCompanyName } from "../../../../lib/subscriptions";
import { logAssignmentMessage } from "../../../../lib/conversation-system-messages";
import { jsonError, jsonOk } from "../../_utils/json";
import { applyUnitOnStageChange } from "../../../../lib/crm-units";
import { recordLeadEvent } from "../../../../lib/lead-timeline";
import { isTenantStage } from "../../../../lib/pipeline-stages";
import { getEmployeeForUser, getVisibleAssigneeNames } from "../../../../lib/permissions-server";

const UNASSIGNED = new Set(["", "بدون موظف"]);

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export const runtime = "nodejs";

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const sessionUser = await getCurrentUser();

  if (!sessionUser) return jsonError("يلزم تسجيل الدخول", 401);
  // A conversation handed over from another project of the same account is worked in its own workspace (lib/workspaces/acting.ts).
  const user = await actingUserForConversation(sessionUser, id);

  const body = (await request.json()) as {
    assignee?: string;
    status?: string;
    unread?: number;
    windowExpired?: boolean;
    tags?: string[];
    pipelineStage?: string;
    dealValue?: number;
  };

  if (body.pipelineStage && !(await isTenantStage(user.tenantId, body.pipelineStage))) {
    return jsonError("مرحلة غير معروفة", 400);
  }

  // The page shows the assign menu to the owner only; the server holds the same line, and the name must be a real employee.
  if (body.assignee !== undefined) {
    if (user.role !== "مالك الحساب") return jsonError("إسناد المحادثات متاح لمالك الحساب فقط", 403);
    if (!UNASSIGNED.has(body.assignee) && !(await prisma.employee.findFirst({ where: { tenantId: user.tenantId, name: body.assignee }, select: { id: true } }))) {
      return jsonError("الموظف غير موجود", 400);
    }
  }

  // Only the owner sees every conversation; everyone else may change only conversations
  // assigned to them (or their team, for a supervisor) or still unassigned.
  const visibleAssignees = await getVisibleAssigneeNames(user, await getEmployeeForUser(user));

  try {
    let previousAssignee = "";
    let customerName = "";
    let previousStage = "";
    let customerPhone = "";
    const conversation = await prisma.$transaction(async (tx) => {
      const existing = await tx.conversation.findFirst({
        where: { id, tenantId: user.tenantId },
        select: { id: true, channel: true, assignee: true, pipelineStage: true, customer: { select: { name: true, phone: true } } }
      });

      if (!existing) throw new Error("not-found");
      if (visibleAssignees && !UNASSIGNED.has(existing.assignee) && !visibleAssignees.includes(existing.assignee)) throw new Error("not-found");
      previousAssignee = existing.assignee;
      customerName = existing.customer.name;
      previousStage = existing.pipelineStage;
      customerPhone = existing.customer.phone;

      // LinkedIn commenters may not be handled as leads (lib/linkedin-data.ts).
      if (existing.channel === "linkedin") {
        delete body.pipelineStage;
        delete body.dealValue;
      }

      if (body.tags) {
        await tx.conversationTag.deleteMany({ where: { conversationId: id, conversation: { tenantId: user.tenantId } } });
        for (const tagName of body.tags) {
          const tenantTag = await tx.tag.findFirst({ where: { tenantId: user.tenantId, name: tagName }, select: { name: true } });
          if (!tenantTag) continue;
          await tx.conversationTag.create({
            data: {
              conversationId: id,
              tagName
            }
          });
        }
      }

      await tx.conversation.updateMany({
        where: { id, tenantId: user.tenantId },
        data: {
          assignee: body.assignee,
          status: body.status,
          unread: typeof body.unread === "number" ? Math.max(0, body.unread) : undefined,
          windowExpired: typeof body.windowExpired === "boolean" ? (body.windowExpired ? 1 : 0) : undefined,
          closedAt: body.status === "closed" ? new Date().toISOString() : undefined,
          pipelineStage: body.pipelineStage,
          dealValue: typeof body.dealValue === "number" && Number.isFinite(body.dealValue) ? Math.max(0, body.dealValue) : undefined
        }
      });
      return tx.conversation.findFirstOrThrow({ where: { id, tenantId: user.tenantId } });
    });

    // The lead status sent to TikTok is this stage: moving a card on the leads page and changing it in the conversation behave the same.
    if (body.pipelineStage && body.pipelineStage !== previousStage) {
      await recordLeadEvent({ tenantId: user.tenantId, conversationId: id, kind: "stage", from: previousStage, to: body.pipelineStage, actor: user.name });
      await applyUnitOnStageChange({ tenantId: user.tenantId, conversationId: id, from: previousStage, to: body.pipelineStage, actor: user.name });
      await notifyStageChange({ tenantId: user.tenantId, conversationId: id, stage: body.pipelineStage, previousStage, phone: customerPhone, dealValue: conversation.dealValue }).catch((error) => {
        console.error(`TikTok event failed for conversation ${id}`, error);
      });
    }

    if (body.assignee !== undefined && body.assignee !== previousAssignee) {
      // A normal reassignment inside the conversation's own project ends any hand-over to another project's employee.
      await clearCrossAssignment(user.tenantId, id).catch(() => undefined);
      await logAdminAction(
        user.tenantId,
        await getTenantCompanyName(user.tenantId),
        `تم إسناد محادثة "${customerName}" إلى ${body.assignee || "بدون موظف"} بواسطة ${user.name}.`,
        "معلومة",
        "المحادثات"
      );
      await logAssignmentMessage({
        conversationId: id,
        tenantId: user.tenantId,
        assignee: body.assignee || "",
        assignedBy: user.name
      });
    }

    if (body.status === "closed") {
      await runAutomations("تم إغلاق الرسالة", { conversationId: id, tenantId: user.tenantId }).catch((error) => {
        console.error(`Automations failed for conversation ${id}`, error);
      });
      await requestRatingIfNeeded(id, user.tenantId).catch((error) => {
        console.error(`Rating request failed for conversation ${id}`, error);
      });
      await enqueueConversationSummary(id, user.tenantId).catch((error) => {
        console.error(`Queuing AI summary failed for conversation ${id}`, error);
      });
      if (conversation.channel !== "linkedin") await triggerWebhookEvent(user.tenantId, "conversation.closed", { conversationId: id }).catch((error) => {
        console.error(`Webhook delivery failed for conversation ${id}`, error);
      });
    }

    return jsonOk(conversation);
  } catch {
    return jsonError("تعذر تحديث المحادثة", 404);
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const user = await getCurrentUser();

  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (user.role !== "مالك الحساب" && user.role !== "مشرف") {
    return jsonError("حذف المحادثات متاح لمالك الحساب أو المشرف فقط", 403);
  }

  try {
    let customerName = "";
    await prisma.$transaction(async (tx) => {
      const existing = await tx.conversation.findFirst({
        where: { id, tenantId: user.tenantId },
        select: { id: true, customer: { select: { name: true } } }
      });

      if (!existing) throw new Error("not-found");
      customerName = existing.customer.name;

      await tx.conversationTag.deleteMany({ where: { conversationId: id, conversation: { tenantId: user.tenantId } } });
      await tx.message.deleteMany({ where: { conversationId: id, conversation: { tenantId: user.tenantId } } });
      await tx.conversation.deleteMany({ where: { id, tenantId: user.tenantId } });
    });

    await logAdminAction(user.tenantId, await getTenantCompanyName(user.tenantId), `تم حذف محادثة "${customerName}" بواسطة ${user.name}.`, "تنبيه", "المحادثات");

    return jsonOk({ id });
  } catch {
    return jsonError("تعذر حذف المحادثة", 404);
  }
}
