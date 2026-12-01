/**
 * Who is waiting for whom. Pure (no database), so the inbox badge, the supervisor's waiting list and escalation
 * (lib/response-sla.ts) all measure the same thing.
 *
 * A customer waits from their LAST message until a person on the team answers. The bot, automations, the off-hours
 * notice and a message that failed to send do not answer them.
 */

export type ThreadMessage = { direction: string; createdAt?: string | null; author?: string | null; deliveryStatus?: string | null };

/**
 * Authors of outbound messages nobody on the team wrote. An empty author is not one of them: it is how a reply sent
 * from the channel's own app (X, e-mail) is stored.
 */
export const AUTOMATIC_AUTHORS: ReadonlySet<string> = new Set([
  "الرد الآلي", "رد آلي - خارج أوقات الدوام", "الأتمتة", "نظام", "نظام التقييم", "Linkly", "Google Business"
]);

/** The author of what the assistant (the bot's AI step and the AI agent) sends; the bot's menus use it too. */
const ASSISTANT_AUTHOR = "الرد الآلي";

/** Whether the assistant's answer reached the customer after `message` (the thread is listed oldest first). */
export function answeredByAssistant<T extends ThreadMessage>(thread: T[], message: T): boolean {
  return thread.slice(thread.indexOf(message) + 1)
    .some((later) => later.direction === "out" && later.deliveryStatus !== "failed" && (later.author ?? "").trim() === ASSISTANT_AUTHOR);
}

/** The author recorded for a reply sent through the developers' API: an outside system answering for the team. */
export const API_REPLY_AUTHOR = "واجهة API";

/** Whether this message reached the customer from a person on the team. */
export function isTeamReply(message: ThreadMessage): boolean {
  return message.direction === "out" && message.deliveryStatus !== "failed" && !AUTOMATIC_AUTHORS.has((message.author ?? "").trim());
}

/** Where the last team reply sits in a thread listed oldest first (-1 when the team never replied). */
export function lastTeamReplyIndex(thread: ThreadMessage[]): number {
  for (let index = thread.length - 1; index >= 0; index -= 1) if (isTeamReply(thread[index])) return index;
  return -1;
}

/** The customer's last message if no one on the team has answered it, otherwise null. The thread is listed oldest first. */
export function lastUnansweredMessage<T extends ThreadMessage>(thread: T[]): T | null {
  for (let index = thread.length - 1; index >= 0; index -= 1) {
    if (isTeamReply(thread[index])) return null;
    if (thread[index].direction === "in") return thread[index];
  }
  return null;
}
