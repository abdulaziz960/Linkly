import { getIntegrationSettings } from "./database";
import { hasInstagramMessage, storeInstagramMessage } from "./instagram-inbox";
import { prisma } from "./prisma";

// Meta only pushes comment webhooks to apps with advanced access, so the inbox
// can also ask Instagram itself for the recent comments on the account's posts.

const GRAPH = "https://graph.instagram.com/v22.0";
const RECENT_POSTS = 15;
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

type Media = { id: string; caption?: string; permalink?: string; comments_count?: number };
type Comment = { id: string; text?: string; timestamp?: string; username?: string; from?: { id?: string; username?: string } };

/** Why returned comments were not added. */
export type SkippedComments = { existing: number; own: number; old: number; anonymous: number };

export type InstagramCommentSync =
  | { ok: true; posts: number; counted: number; returned: number; added: number; skipped: SkippedComments }
  | { ok: false; error: string };

/** Instagram can leave out who wrote a comment and keep only the username: reuse that customer's thread if there is one. */
async function authorByUsername(tenantId: string, username: string) {
  const prefix = tenantId === "tenant-demo" ? "ig-" : `${tenantId}-ig-`;
  const known = await prisma.customer.findFirst({ where: { tenantId, name: username, id: { startsWith: prefix } }, select: { phone: true } });
  return known?.phone || `user-${username}`;
}

async function graph<T>(path: string, accessToken: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${GRAPH}/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set("access_token", accessToken);
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error?.message || `HTTP ${response.status}`);
  return payload as T;
}

export async function syncInstagramComments(tenantId: string, now = Date.now()): Promise<InstagramCommentSync> {
  const settings = await getIntegrationSettings("instagram", tenantId);
  const accountId = settings.wabaId?.trim();
  const accessToken = settings.accessToken?.trim();
  if (!accountId || !accessToken) return { ok: false, error: "اربط حساب Instagram أولاً" };

  try {
    const me = await graph<{ id?: string; user_id?: string; username?: string }>("me", accessToken, { fields: "id,user_id,username" });
    const own = new Set([accountId, me.id, me.user_id].filter(Boolean).map(String));
    const media = (await graph<{ data?: Media[] }>("me/media", accessToken, { fields: "id,caption,permalink,comments_count", limit: String(RECENT_POSTS) })).data ?? [];
    const result = { ok: true as const, posts: media.length, counted: 0, returned: 0, added: 0, skipped: { existing: 0, own: 0, old: 0, anonymous: 0 } };

    for (const post of media) {
      if (!post.comments_count) continue;
      result.counted += post.comments_count;
      const comments = (await graph<{ data?: Comment[] }>(`${encodeURIComponent(post.id)}/comments`, accessToken, { fields: "id,text,timestamp,username,from", limit: "50" })).data ?? [];
      result.returned += comments.length;

      // Oldest first, so the conversation's last message is the newest comment.
      for (const comment of [...comments].reverse()) {
        const fromId = String(comment.from?.id || "");
        const username = comment.from?.username || comment.username;
        const receivedAt = new Date(comment.timestamp || "");
        if ((fromId && own.has(fromId)) || (me.username && username === me.username)) { result.skipped.own += 1; continue; }
        if (!fromId && !username) { result.skipped.anonymous += 1; continue; }
        if (Number.isNaN(receivedAt.getTime()) || now - receivedAt.getTime() > RECENT_MS) { result.skipped.old += 1; continue; }
        if (await hasInstagramMessage(comment.id)) { result.skipped.existing += 1; continue; }
        const authorId = fromId || await authorByUsername(tenantId, username!);
        await storeInstagramMessage({
          instagramUserId: authorId,
          name: username,
          text: `تعليق: ${comment.text || "تعليق وارد من Instagram"}`,
          direction: "in",
          tenantId,
          messageId: comment.id,
          receivedAt,
          // A comment pulled after the fact must not set off automatic messages.
          skipAutomations: true,
          source: { type: "instagram_post", id: post.id, url: post.permalink, label: post.caption ? `بوست: ${post.caption.slice(0, 70)}` : "البوست المرتبط بالتعليق" }
        });
        result.added += 1;
      }
    }
    return result;
  } catch (error) {
    console.error("Instagram comment sync failed", error);
    return { ok: false, error: error instanceof Error ? error.message : "تعذر الاتصال بإنستغرام" };
  }
}
