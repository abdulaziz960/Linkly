import type { Conversation, Message } from "../app/dashboard/types";

/** The inbox carries this many of each conversation's latest messages, plus everything of the last day. */
export const RECENT_MESSAGES = 50;

/** Older messages by conversation, for the reports: only who wrote and when. */
export type MessageActivity = Record<string, Array<[direction: Message["direction"], createdAt: string]>>;

/** What changed in the inbox since the copy a client holds (inboxDelta in lib/built-inbox.ts). */
export type InboxDelta = { delta: true; data: Conversation[]; /** Where each of `data` stands in the new inbox. */ at: number[]; removed: string[] };

/** The new inbox, in the server's order. `held` must be the list the request's ETag named; unchanged conversations stay the same objects. */
export function mergeInbox(held: Conversation[], { data, at, removed }: InboxDelta): Conversation[] {
  const gone = new Set([...removed, ...data.map((conversation) => conversation.id)]);
  const kept = held.filter((conversation) => !gone.has(conversation.id));
  let next = 0;
  return Array.from({ length: kept.length + data.length }, (_, index) => (at[next] === index ? data[next++] : kept[index - next]));
}

/** An open conversation: its whole thread, once loaded, before the recent messages the inbox keeps fresh. */
export function withThread(conversation: Conversation, thread: Message[]): Conversation {
  const recent = new Set(conversation.messages.map((message) => message.id));
  const start = thread.findIndex((message) => recent.has(message.id));
  const older = start === -1 ? thread : thread.slice(0, start);
  return older.length ? { ...conversation, messages: [...older, ...conversation.messages] } : conversation;
}

export function withActivity(conversations: Conversation[], activity: MessageActivity): Conversation[] {
  return conversations.map((conversation) => {
    const from = conversation.messages[0]?.createdAt;
    const older = from ? (activity[conversation.id] ?? []).filter(([, createdAt]) => createdAt < from) : [];
    if (!older.length) return conversation;
    const messages = older.map(([direction, createdAt], index): Message => ({ id: `older-${index}`, direction, createdAt, text: "", time: "" }));
    return { ...conversation, messages: [...messages, ...conversation.messages] };
  });
}
