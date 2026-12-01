import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { formatMessageTime } from "./time";
import { dismissedMarker, isStillEscalated } from "./needs-reply";

/** How far back a thread is read to decide whether its alert still stands. */
const MAX_THREAD = 100;

/**
 * Takes a conversation off the escalated list by hand, without replying: nothing is sent to the customer and the
 * conversation stays as it is. A later message of theirs that goes unanswered escalates it again.
 * `assignees` limits it to the conversations that person may see. Returns whether it was on the list.
 */
export async function dismissEscalation(input: { tenantId: string; conversationId: string; by: string; assignees?: string[] }): Promise<boolean> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, tenantId: input.tenantId, ...(input.assignees ? { assignee: { in: input.assignees } } : {}) },
    select: {
      escalatedForMessageId: true,
      messages: { where: { direction: { in: ["in", "out"] } }, orderBy: { createdAt: "desc" }, take: MAX_THREAD, select: { id: true, direction: true, text: true, attachmentType: true, author: true, createdAt: true, deliveryStatus: true } }
    }
  });
  if (!conversation?.escalatedForMessageId) return false;
  const thread = [...conversation.messages].reverse();
  if (!isStillEscalated(thread, conversation.escalatedForMessageId)) return false;
  const newest = [...thread].reverse().find((message) => message.direction === "in")!;
  const claimed = await prisma.conversation.updateMany({
    where: { id: input.conversationId, tenantId: input.tenantId, escalatedForMessageId: conversation.escalatedForMessageId },
    data: { escalatedForMessageId: dismissedMarker(newest.id) }
  });
  if (!claimed.count) return false;
  const now = new Date();
  await prisma.message.create({
    data: {
      id: `sys-escalation-off-${randomUUID()}`,
      conversationId: input.conversationId,
      direction: "note",
      text: `أزال ${input.by} هذه المحادثة من التصعيد.`,
      time: formatMessageTime(now),
      createdAt: now.toISOString(),
      author: "",
      sourceType: "system_escalation_dismissed"
    }
  }).catch((error) => console.error("Failed to log the escalation removal", error));
  return true;
}
