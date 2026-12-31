import type { Conversation, Message } from "../app/dashboard/types";

/** The inbox carries this many of each conversation's latest messages, plus everything of the last day. */
export const RECENT_MESSAGES = 50;

/** Older messages by conversation, for the reports: only who wrote and when. */
export type MessageActivity = Record<string, Array<[direction: Message["direction"], createdAt: string]>>;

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
