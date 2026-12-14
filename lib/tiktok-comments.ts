import { getTikTokAccountAuth } from "./tiktok-accounts";
import { storeTikTokMessage } from "./tiktok-inbox";
import { prisma } from "./prisma";

// TikTok API for Business (organic comments). The field names follow TikTok's
// official SDK; the host and the version prefix are the ones its docs give for
// the Business API, so they live in one constant to change in one place.
const BASE = "https://business-api.tiktok.com/open_api/v1.3";
const RECENT_VIDEOS = 10;
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

type ApiEnvelope<T> = { code?: number; message?: string; data?: T };
type Video = { item_id?: string; caption?: string; share_url?: string };
type TikTokComment = {
  comment_id: string;
  video_id?: string;
  unique_identifier?: string;
  user_id?: string;
  username?: string;
  display_name?: string;
  text?: string;
  create_time?: number;
  owner?: boolean;
  status?: "PUBLIC" | "HIDDEN";
};

export type SkippedTikTokComments = { existing: number; own: number; old: number; anonymous: number };
export type TikTokCommentSync =
  | { ok: true; posts: number; counted: number; returned: number; added: number; skipped: SkippedTikTokComments }
  | { ok: false; error: string };

export class TikTokApiError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

async function call<T>(method: "GET" | "POST", path: string, accessToken: string, payload: Record<string, unknown>): Promise<T> {
  const url = new URL(`${BASE}/${path}`);
  const init: RequestInit = { method, headers: { "Access-Token": accessToken }, signal: AbortSignal.timeout(10000) };
  if (method === "GET") {
    // TikTok takes arrays and objects as JSON inside the query string.
    for (const [key, value] of Object.entries(payload)) {
      if (value === undefined || value === "") continue;
      url.searchParams.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
    }
  } else {
    init.headers = { ...init.headers, "Content-Type": "application/json" };
    init.body = JSON.stringify(payload);
  }
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!response.ok || !body || (body.code !== undefined && body.code !== 0)) {
    throw new TikTokApiError(body?.message || `HTTP ${response.status}`, response.ok ? 400 : response.status);
  }
  return (body.data ?? {}) as T;
}

export async function listTikTokVideos(businessId: string, accessToken: string) {
  const data = await call<{ videos?: Video[] }>("GET", "business/video/list/", accessToken, {
    business_id: businessId,
    fields: ["item_id", "caption", "share_url"],
    max_count: RECENT_VIDEOS
  });
  return data.videos ?? [];
}

export async function listTikTokComments(businessId: string, accessToken: string, videoId: string) {
  const data = await call<{ comments?: TikTokComment[] }>("GET", "business/comment/list/", accessToken, {
    business_id: businessId,
    video_id: videoId,
    status: "ALL",
    sort_field: "create_time",
    sort_type: "desc",
    max_count: 30
  });
  return data.comments ?? [];
}

export async function replyToTikTokComment(businessId: string, accessToken: string, videoId: string, commentId: string, text: string) {
  const data = await call<{ comment_id?: string }>("POST", "business/comment/reply/create/", accessToken, {
    business_id: businessId,
    video_id: videoId,
    comment_id: commentId,
    text
  });
  return data;
}

export async function hideTikTokComment(businessId: string, accessToken: string, videoId: string, commentId: string, hide = true) {
  await call("POST", "business/comment/hide/", accessToken, {
    business_id: businessId,
    video_id: videoId,
    comment_id: commentId,
    action: hide ? "HIDE" : "UNHIDE"
  });
}

export async function syncTikTokComments(tenantId: string, now = Date.now()): Promise<TikTokCommentSync> {
  const auth = await getTikTokAccountAuth(tenantId, now);
  if (!auth) return { ok: false, error: "اربط صلاحية التعليقات من TikTok أولاً" };
  const { businessId, accessToken } = auth;

  try {
    let videos: Video[];
    try {
      videos = (await listTikTokVideos(businessId, accessToken)).filter((video) => video.item_id);
    } catch (error) {
      // Accounts authorized before video.list was requested are refused by TikTok until they authorize again.
      if (!(error instanceof TikTokApiError)) throw error;
      console.error("TikTok video list failed", error);
      return { ok: false, error: "أعد ربط تعليقات TikTok من صفحة التكاملات للسماح بقراءة الفيديوهات" };
    }
    const result = { ok: true as const, posts: videos.length, counted: 0, returned: 0, added: 0, skipped: { existing: 0, own: 0, old: 0, anonymous: 0 } };

    for (const video of videos) {
      const comments = await listTikTokComments(businessId, accessToken, video.item_id!);
      result.counted += comments.length;
      result.returned += comments.length;

      // Oldest first, so the conversation's last message is the newest comment.
      for (const comment of [...comments].reverse()) {
        const authorId = comment.unique_identifier || comment.user_id || comment.username || "";
        const receivedAt = new Date((comment.create_time ?? 0) * 1000);
        if (comment.owner) { result.skipped.own += 1; continue; }
        if (!authorId) { result.skipped.anonymous += 1; continue; }
        if (Number.isNaN(receivedAt.getTime()) || now - receivedAt.getTime() > RECENT_MS) { result.skipped.old += 1; continue; }
        if (await prisma.message.findFirst({ where: { id: `tt-${comment.comment_id}` }, select: { id: true } })) { result.skipped.existing += 1; continue; }
        await storeTikTokMessage({
          tenantId,
          tiktokUserId: authorId,
          name: comment.display_name || comment.username,
          text: `تعليق: ${comment.text || "تعليق وارد من TikTok"}`,
          direction: "in",
          messageId: comment.comment_id,
          receivedAt,
          skipAutomations: true,
          source: { type: "tiktok_comment", id: video.item_id, url: video.share_url, label: video.caption ? `فيديو: ${video.caption.slice(0, 70)}` : "الفيديو المرتبط بالتعليق" }
        });
        result.added += 1;
      }
    }
    return result;
  } catch (error) {
    console.error("TikTok comment sync failed", error);
    return { ok: false, error: error instanceof Error ? error.message : "تعذر الاتصال بتيك توك" };
  }
}
