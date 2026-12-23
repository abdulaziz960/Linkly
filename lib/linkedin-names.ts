import type { Conversation } from "../app/dashboard/types";
import { getIntegrationSettings } from "./database";
import { firstChar } from "./first-char";
import { getMemberName } from "./linkedin";

// LinkedIn allows another member's name to be kept for 24 hours at most and never stored
// (https://learn.microsoft.com/en-us/linkedin/marketing/data-storage-requirements), so names live in this process's
// memory only, for half of that. The database keeps the neutral "LinkedIn xxxx" name (lib/linkedin-inbox.ts).
const NAME_TTL_MS = 12 * 60 * 60 * 1000;
// A member who hides their profile (or a refused lookup) is asked for again after a while, not on every poll.
const NO_NAME_TTL_MS = 30 * 60 * 1000;
// The inbox never waits longer than this for LinkedIn: a name that comes later shows on the next refresh.
const WAIT_MS = 2_000;
const MAX_LOOKUPS = 20;
const MAX_ENTRIES = 2_000;

const names = new Map<string, { name: string; until: number }>();
const pending = new Map<string, Promise<void>>();

export function forgetLinkedinNames() {
  names.clear();
}

async function lookUp(tenantId: string, urns: string[]) {
  const settings = await getIntegrationSettings("linkedin", tenantId);
  if (settings.status !== "connected" || !settings.accessToken?.trim()) return;
  await Promise.all(urns.map(async (urn) => {
    const name = await getMemberName(settings, urn).catch((error) => {
      console.warn("LinkedIn member name lookup failed", { tenantId, message: error instanceof Error ? error.message : String(error) });
      return "";
    });
    if (names.size >= MAX_ENTRIES) names.clear();
    names.set(`${tenantId}|${urn}`, { name, until: Date.now() + (name ? NAME_TTL_MS : NO_NAME_TTL_MS) });
  }));
}

/** The same conversations with LinkedIn commenters' real names, for showing in the inbox only. */
export async function withLinkedinNames<T extends Pick<Conversation, "channel" | "phone" | "customer" | "initial">>(tenantId: string, conversations: T[]): Promise<T[]> {
  const isMember = (conversation: T) => conversation.channel === "linkedin" && conversation.phone.startsWith("urn:li:person:");
  const urns = [...new Set(conversations.filter(isMember).map((conversation) => conversation.phone))];
  if (!urns.length) return conversations;

  const now = Date.now();
  for (const [key, entry] of names) if (entry.until <= now) names.delete(key);
  const missing = urns.filter((urn) => !names.has(`${tenantId}|${urn}`)).slice(0, MAX_LOOKUPS);
  if (missing.length) {
    // One lookup at a time per workspace, shared by every open tab.
    let lookup = pending.get(tenantId);
    if (!lookup) {
      lookup = lookUp(tenantId, missing)
        .catch((error) => console.error("LinkedIn names could not be read", error))
        .finally(() => pending.delete(tenantId));
      pending.set(tenantId, lookup);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([lookup, new Promise<void>((resolve) => { timer = setTimeout(resolve, WAIT_MS); })]);
    clearTimeout(timer);
  }

  return conversations.map((conversation) => {
    const name = isMember(conversation) ? names.get(`${tenantId}|${conversation.phone}`)?.name : "";
    return name ? { ...conversation, customer: name, initial: firstChar(name) || conversation.initial } : conversation;
  });
}
