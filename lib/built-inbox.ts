import { createHash } from "crypto";
import type { Conversation } from "../app/dashboard/types";
import { RECENT_MESSAGES } from "./conversation-window";
import { getConversationMarks, getConversations } from "./database";
import { withLinkedinNames } from "./linkedin-names";

// The last inbox built for each (workspace, visible-assignees) pair, kept while the cheap fingerprint
// (lib/conversations-version.ts) says nothing changed: an unchanged inbox is answered from memory instead of being
// rebuilt on every poll of every open tab. When something did change only the conversations it touched are rebuilt, but
// never for longer than MAX_AGE_MS: then the whole inbox is, which also picks up what the marks cannot see.
const MAX_AGE_MS = 30_000;
// An open dashboard asks at least every 30 seconds: an inbox nobody asked for in this long has no one looking at it.
const IDLE_MS = 90_000;
const MAX_ENTRIES = 30;
// All kept inboxes together, in bytes of JSON: a big account's is tens of megabytes, so a count alone does not bound them.
const MAX_BYTES = 150_000_000;
// With more changed conversations than this, reading everything at once is the cheaper way.
const MAX_PARTIAL = 500;
const MAX_KNOWN_VERSIONS = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

type Item = {
  id: string;
  json: Buffer;
  /** See getConversationMarks. */
  mark: string;
  /** When its content changes by itself: the 24-hour window closes, or a message leaves the last day. */
  until: number;
  /** The build that last changed or moved it. */
  since: number;
};
export type BuiltInbox = {
  version: string;
  etag: string;
  items: Item[];
  bytes: number;
  build: number;
  /** The builds a client may still hold, by ETag, oldest first. */
  known: Map<string, number>;
  /** Conversations that left the inbox, with the build they left in. */
  removed: Map<string, number>;
  fullAt: number;
  usedAt: number;
};

const builtInboxes = new Map<string, BuiltInbox>();
const building = new Map<string, Promise<BuiltInbox>>();

const COMMA = Buffer.from(",");
/** The full response, in pieces: the ETag is a hash of exactly these bytes. */
function pieces(items: Item[]) {
  return [Buffer.from('{"ok":true,"data":['), ...items.flatMap((item, index) => (index ? [COMMA, item.json] : [item.json])), Buffer.from("]}")];
}

export const inboxBody = (inbox: BuiltInbox) => Buffer.concat(pieces(inbox.items));

/**
 * What changed since the inbox with this ETag, for mergeInbox (lib/conversation-window.ts), or null when this server
 * does not know it. The ETag is a hash of the content, so whoever holds it holds exactly that list, whichever server,
 * workspace or scope it came from.
 */
export function inboxDelta(inbox: BuiltInbox, etag: string | null): string | null {
  const from = inbox.known.get(etag ?? "");
  if (from === undefined) return null;
  const at = inbox.items.flatMap((item, index) => (item.since > from ? [index] : []));
  const removed = [...inbox.removed].filter(([, build]) => build > from).map(([id]) => id);
  return `{"ok":true,"delta":true,"at":${JSON.stringify(at)},"removed":${JSON.stringify(removed)},"data":[${at.map((index) => inbox.items[index].json.toString()).join(",")}]}`;
}

function changesAt(conversation: Conversation, after: number) {
  const { messages } = conversation;
  const lastInbound = conversation.channel === "whatsapp" && !conversation.windowExpired ? messages.findLast((message) => message.direction === "in") : undefined;
  const oldest = messages.length > RECENT_MESSAGES ? messages[0] : undefined;
  return Math.min(...[lastInbound, oldest].map((message) => Date.parse(message?.createdAt ?? "") + DAY_MS).filter((at) => at > after));
}

async function build(previous: BuiltInbox | undefined, version: string, tenantId: string, assignees: string | string[] | undefined, recent: boolean): Promise<BuiltInbox> {
  const startedAt = Date.now();
  const young = previous && startedAt - previous.fullAt < MAX_AGE_MS;
  // Read before the conversations, so one written in between is rebuilt again next time rather than missed. The regular
  // whole rebuild keeps the marks it has: they still stand for every conversation whose content turns out the same.
  const readMarks = recent && (!previous || young);
  const marks = readMarks ? await getConversationMarks(tenantId, assignees) : new Map(previous?.items.map((item) => [item.id, item.mark]));
  const before = new Map(previous?.items.map((item, index) => [item.id, index]));
  const held = (id: string) => previous?.items[before.get(id) ?? -1];

  let stale: string[] | undefined;
  if (recent && young) {
    stale = [...marks].filter(([id, mark]) => !mark || held(id)?.mark !== mark || held(id)!.until <= startedAt).map(([id]) => id);
    if (stale.length > MAX_PARTIAL) stale = undefined;
  }
  const loaded = stale?.length === 0 ? [] : await withLinkedinNames(tenantId, await getConversations(tenantId, assignees, { recent, id: stale }));
  const fresh = loaded.map((conversation): Item => ({
    id: conversation.id, json: Buffer.from(JSON.stringify(conversation)), mark: marks.get(conversation.id) ?? "", until: changesAt(conversation, startedAt), since: 0
  }));
  let next = fresh;
  if (stale) {
    const rebuilt = new Map(fresh.map((item) => [item.id, item]));
    const asked = new Set(stale);
    next = [...marks.keys()].flatMap((id) => (asked.has(id) ? rebuilt.get(id) : held(id)) ?? []);
  }

  // The same content in the same order relative to the others that did not change: a client that has it keeps it.
  const number = (previous?.build ?? 0) + 1;
  let last = -1;
  const items = next.map((item) => {
    const index = before.get(item.id) ?? -1;
    const old = previous?.items[index];
    if (!old || index < last || !old.json.equals(item.json)) return { ...item, mark: readMarks ? item.mark : "", since: number };
    last = index;
    return { ...item, json: old.json, since: old.since };
  });

  const hash = createHash("sha1");
  for (const piece of pieces(items)) hash.update(piece);
  const etag = `"${hash.digest("base64url")}"`;

  const known = new Map(previous?.known);
  known.delete(etag);
  known.set(etag, number);
  if (known.size > MAX_KNOWN_VERSIONS) known.delete(known.keys().next().value!);
  const removed = new Map(previous?.removed);
  const present = new Set(items.map((item) => item.id));
  for (const id of before.keys()) if (!present.has(id)) removed.set(id, number);
  const oldest = known.values().next().value!;
  for (const [id, at] of removed) if (present.has(id) || at <= oldest) removed.delete(id);

  return { version, etag, items, bytes: items.reduce((sum, item) => sum + item.json.length, 0), build: number, known, removed, fullAt: stale ? previous!.fullAt : startedAt, usedAt: Date.now() };
}

/** `version`: the inbox's current fingerprint, read before calling this. */
export async function getBuiltInbox(version: string, tenantId: string, assignees: string | string[] | undefined, recent: boolean): Promise<BuiltInbox> {
  const key = `${recent ? "recent" : "all"}|${tenantId}|${Array.isArray(assignees) ? [...assignees].sort().join(",") : assignees ?? "*"}`;
  let inbox = builtInboxes.get(key);
  if (!inbox || inbox.version !== version || Date.now() - inbox.fullAt >= MAX_AGE_MS) {
    // Every open tab asks at the same moment: one build answers them all.
    const buildKey = `${key}|${version}`;
    let pending = building.get(buildKey);
    if (!pending) {
      pending = build(inbox, version, tenantId, assignees, recent).finally(() => building.delete(buildKey));
      building.set(buildKey, pending);
    }
    inbox = await pending;
  }
  inbox.usedAt = Date.now();
  // Last in the map = used last.
  builtInboxes.delete(key);
  builtInboxes.set(key, inbox);
  let bytes = [...builtInboxes.values()].reduce((sum, entry) => sum + entry.bytes, 0);
  for (const [other, entry] of builtInboxes) {
    if (other === key || (builtInboxes.size <= MAX_ENTRIES && bytes <= MAX_BYTES && Date.now() - entry.usedAt < IDLE_MS)) continue;
    builtInboxes.delete(other);
    bytes -= entry.bytes;
  }
  return inbox;
}
