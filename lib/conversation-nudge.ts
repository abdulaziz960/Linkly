import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { formatMessageTime } from "./time";
import { isStillEscalated } from "./needs-reply";
import { notifyUsers } from "./push-notifications";

/** One reminder per conversation in this window, so a double tap or two supervisors do not flood the employee. */
export const NUDGE_COOLDOWN_MINUTES = 5;
export const NUDGE_SOURCE = "system_nudge";
const MAX_THREAD = 100;

export type NudgeResult =
  | { ok: true; employee: string; devices: number }
  | { ok: false; reason: "not_found" | "not_escalated" | "unassigned" | "no_account" | "self" | "too_soon" };

/**
 * A supervisor or the owner reminds the assigned employee of an escalated conversation: a push notification on the
 * employee's devices and a line inside the conversation. Nothing is sent to the customer.
 * `assignees` limits it to the conversations the sender may see.
 */
export async function nudgeAssignee(input: { tenantId: string; conversationId: string; by: { id: string; name: string; role: string }; assignees?: string[] }): Promise<NudgeResult> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, tenantId: input.tenantId, ...(input.assignees ? { assignee: { in: input.assignees } } : {}) },
    select: {
      assignee: true,
      escalatedForMessageId: true,
      customer: { select: { name: true, phone: true } },
      messages: { where: { direction: { in: ["in", "out"] } }, orderBy: { createdAt: "desc" }, take: MAX_THREAD, select: { id: true, direction: true, text: true, attachmentType: true, author: true, createdAt: true, deliveryStatus: true } }
    }
  });
  if (!conversation) return { ok: false, reason: "not_found" };
  if (!conversation.escalatedForMessageId || !isStillEscalated([...conversation.messages].reverse(), conversation.escalatedForMessageId)) return { ok: false, reason: "not_escalated" };
  const assignee = conversation.assignee.trim();
  if (!assignee || assignee === "بدون موظف") return { ok: false, reason: "unassigned" };
  const employee = await prisma.employee.findFirst({ where: { tenantId: input.tenantId, name: assignee }, select: { userId: true } });
  if (!employee?.userId) return { ok: false, reason: "no_account" };
  if (employee.userId === input.by.id) return { ok: false, reason: "self" };

  const now = new Date();
  const since = new Date(now.getTime() - NUDGE_COOLDOWN_MINUTES * 60_000).toISOString();
  const recent = await prisma.message.findFirst({ where: { conversationId: input.conversationId, sourceType: NUDGE_SOURCE, createdAt: { gt: since } }, select: { id: true } });
  if (recent) return { ok: false, reason: "too_soon" };

  const sender = input.by.role === "مالك الحساب" ? "الإدارة" : `مشرفك ${input.by.name}`.trim();
  await prisma.message.create({
    data: {
      id: `sys-nudge-${randomUUID()}`,
      conversationId: input.conversationId,
      direction: "note",
      text: `⚠️ تنبيه إلى ${assignee} من ${input.by.name || "المشرف"}: لم يتم الرد على العميل حتى الآن، بادر بالرد.`,
      time: formatMessageTime(now),
      createdAt: now.toISOString(),
      author: "",
      sourceType: NUDGE_SOURCE
    }
  });
  const devices = await prisma.pushSubscription.count({ where: { userId: employee.userId } });
  const phone = conversation.customer.phone;
  await notifyUsers([employee.userId], {
    title: `⚠️ تنبيه من ${sender}`,
    body: `لم يتم الرد على ${conversation.customer.name} حتى الآن، بادر بالرد على المحادثة.`,
    url: phone ? `/dashboard?view=inbox&phone=${encodeURIComponent(phone)}&name=${encodeURIComponent(conversation.customer.name)}` : "/dashboard?view=inbox",
    tag: `nudge-${input.conversationId}`
  }).catch((error) => console.error(`Nudge push failed for conversation ${input.conversationId}`, error));
  return { ok: true, employee: assignee, devices };
}
