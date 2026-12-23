import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * LinkedIn's rules for what members write and who they are, read through the Community Management API
 * (https://learn.microsoft.com/en-us/linkedin/marketing/data-storage-requirements and .../restricted-use-cases):
 *  - a member's comment may be stored for 48 hours at most; what the Page itself wrote is not limited that way;
 *  - it may only be shown inside the app to the Page's own team: no export, no API, no webhook, no AI provider;
 *  - it may not feed sales, advertising or a CRM: a commenter is never a contact, a lead or a campaign recipient.
 */
export const LINKEDIN_COMMENT_MAX_AGE_MS = 48 * 60 * 60 * 1000;

// Commenters are stored with their LinkedIn URN in the phone field (lib/linkedin-inbox.ts).
const LINKEDIN_URN_PREFIX = "urn:li:";

/** Prisma filter that leaves LinkedIn commenters out of anything that lists or targets customers. */
export const notLinkedinCustomer = { NOT: { phone: { startsWith: LINKEDIN_URN_PREFIX } } } satisfies Prisma.CustomerWhereInput;

export function isLinkedinCustomer(customer: { phone: string }) {
  return customer.phone.startsWith(LINKEDIN_URN_PREFIX);
}

/** The oldest moment a member's comment may still be stored from. */
export function linkedinCommentCutoff(now = Date.now()) {
  return new Date(now - LINKEDIN_COMMENT_MAX_AGE_MS).toISOString();
}

async function deleteConversations(conversationIds: string[]) {
  if (!conversationIds.length) return;
  const owners = await prisma.conversation.findMany({ where: { id: { in: conversationIds } }, select: { customerId: true } });
  const customerIds = [...new Set(owners.map((owner) => owner.customerId))];
  const inConversations = { conversationId: { in: conversationIds } };
  await prisma.$transaction([
    prisma.message.deleteMany({ where: inConversations }),
    prisma.conversationTag.deleteMany({ where: inConversations }),
    prisma.conversationInsight.deleteMany({ where: inConversations }),
    prisma.conversation.deleteMany({ where: { id: { in: conversationIds } } }),
    prisma.customer.deleteMany({ where: { id: { in: customerIds }, phone: { startsWith: LINKEDIN_URN_PREFIX }, conversations: { none: {} } } })
  ]);
}

/**
 * Deletes every LinkedIn comment older than 48 hours, with the copies of its text (the quote on our reply and the
 * conversation preview). The Page's own replies stay; a conversation left without any is removed with its commenter.
 * Runs from both crons and whenever the inbox is read, so it never depends on one scheduled job.
 */
export async function purgeExpiredLinkedinComments(tenantId?: string, now = Date.now()): Promise<{ deleted: number }> {
  const expired = await prisma.message.findMany({
    where: { direction: "in", createdAt: { lt: linkedinCommentCutoff(now) }, conversation: { channel: "linkedin", ...(tenantId ? { tenantId } : {}) } },
    select: { id: true, conversationId: true },
    orderBy: { createdAt: "asc" },
    take: 500
  });
  if (!expired.length) return { deleted: 0 };

  const ids = expired.map((message) => message.id);
  const conversationIds = [...new Set(expired.map((message) => message.conversationId))];
  await prisma.$transaction([
    prisma.message.updateMany({ where: { conversationId: { in: conversationIds }, replyToMessageId: { in: ids } }, data: { replyToText: "", replyToAuthor: "" } }),
    prisma.message.deleteMany({ where: { id: { in: ids } } })
  ]);

  const emptied: string[] = [];
  for (const id of conversationIds) {
    const last = await prisma.message.findFirst({ where: { conversationId: id, direction: { in: ["in", "out"] } }, orderBy: { createdAt: "desc" }, select: { text: true } });
    if (!last) {
      emptied.push(id);
      continue;
    }
    const waiting = await prisma.message.count({ where: { conversationId: id, direction: "in" } });
    await prisma.conversation.updateMany({ where: { id }, data: { lastMessage: last.text, ...(waiting ? {} : { unread: 0 }) } });
  }
  await deleteConversations(emptied);
  return { deleted: ids.length };
}

/** Everything read from LinkedIn for a workspace: deleted when it disconnects its Page. */
export async function deleteLinkedinData(tenantId: string) {
  const conversations = await prisma.conversation.findMany({ where: { tenantId, channel: "linkedin" }, select: { id: true } });
  await deleteConversations(conversations.map((conversation) => conversation.id));
  await prisma.customer.deleteMany({ where: { tenantId, phone: { startsWith: LINKEDIN_URN_PREFIX }, conversations: { none: {} } } });
}
