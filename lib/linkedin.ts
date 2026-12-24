import type { NextRequest } from "next/server";
import { prisma } from "./prisma";
import { encryptSecret, decryptSecret } from "./secret-storage";
import { getAppOrigin } from "./app-url";
import type { IntegrationSettings } from "../app/dashboard/types";

// LinkedIn's Community Management API - the only realistic way to read/reply
// to activity on a LinkedIn Company Page from a third-party app. Unlike
// YouTube's Data API, this product is gated: it must be requested and
// approved per-app in the LinkedIn Developer Portal, tied to a verified
// Company Page. There is no LinkedIn equivalent of DMs for third parties at
// all - only comments on the page's own posts are reachable here.
// LinkedIn REST APIs require a YYYYMM version header, and each version is only supported for about a year: after
// that every call fails. 202611 is supported until 2027-11-16 - move to a newer one before then
// (https://learn.microsoft.com/en-us/linkedin/marketing/versioning).
export const linkedinVersion = "202611";
// The Posts API reads the page's posts with r_organization_social; the Comments API lists only the "_feed" ones.
// r_basicprofile is the Profile API's permission, for the commenter's name (getMemberName).
export const linkedinScope = "r_organization_social w_organization_social r_organization_social_feed w_organization_social_feed rw_organization_admin r_basicprofile";

export function getLinkedinRedirectUri(request: NextRequest) {
  return `${getAppOrigin(request)}/api/linkedin/callback`;
}

function envValue(value?: string) {
  return value?.split(/\s+/).find(Boolean)?.trim() || "";
}

export function linkedinClientId() {
  return envValue(process.env.LINKEDIN_CLIENT_ID);
}

export function linkedinClientSecret() {
  return envValue(process.env.LINKEDIN_CLIENT_SECRET);
}

function decryptStoredToken(value: string) {
  try {
    return decryptSecret(value);
  } catch (error) {
    console.error("LinkedIn: failed to decrypt a stored token", error);
    return "";
  }
}

function restHeaders(accessToken: string) {
  return {
    Authorization: `Bearer ${accessToken}`,
    "LinkedIn-Version": linkedinVersion,
    "X-Restli-Protocol-Version": "2.0.0"
  };
}

/**
 * LinkedIn only issues a refresh token if the app has been separately
 * approved for "Programmatic Refresh Tokens" - without that, the access
 * token from the initial OAuth grant is valid ~60 days with no way to
 * silently renew it, and the tenant has to reconnect from Settings once it
 * expires. This throws in that case rather than pretending a refresh
 * happened - callers should surface "reconnect LinkedIn" to the user.
 */
export async function refreshLinkedinAccessToken(settings: IntegrationSettings): Promise<string> {
  const clientId = linkedinClientId();
  const clientSecret = linkedinClientSecret();
  const refreshToken = decryptStoredToken(settings.linkedinRefreshToken);
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("LinkedIn credentials are incomplete, or this connection has no refresh token - reconnect LinkedIn from Settings.");
  }

  const response = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret
    })
  });
  const payload = await response.json().catch(() => null) as { access_token?: string; expires_in?: number; error_description?: string; error?: string } | null;

  if (!response.ok || !payload?.access_token) {
    throw new Error(payload?.error_description || payload?.error || "Unable to refresh the LinkedIn token");
  }

  await prisma.integrationSetting.updateMany({
    where: { id: settings.id, tenantId: settings.tenantId },
    data: {
      accessToken: encryptSecret(payload.access_token),
      linkedinTokenExpiresAt: new Date(Date.now() + Number(payload.expires_in || 3600) * 1000).toISOString(),
      updatedAt: new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
        dateStyle: "medium",
        timeStyle: "short",
        numberingSystem: "latn",
        calendar: "gregory",
        timeZone: "Asia/Riyadh"
      }).format(new Date())
    }
  });

  return payload.access_token;
}

async function getValidAccessToken(settings: IntegrationSettings): Promise<string> {
  const expiresAt = settings.linkedinTokenExpiresAt ? new Date(settings.linkedinTokenExpiresAt).getTime() : 0;
  if (expiresAt - Date.now() > 60_000) return decryptStoredToken(settings.accessToken);
  return refreshLinkedinAccessToken(settings);
}

export async function fetchLinkedinWithAutoRefresh(settings: IntegrationSettings, input: string | URL, init: RequestInit = {}) {
  const token = await getValidAccessToken(settings);
  const response = await fetch(input, {
    ...init,
    headers: { ...restHeaders(token), ...(init.headers || {}) }
  });

  if (response.status !== 401) return response;

  const freshToken = await refreshLinkedinAccessToken(settings);
  return fetch(input, {
    ...init,
    headers: { ...restHeaders(freshToken), ...(init.headers || {}) }
  });
}

export type LinkedinPage = { id: string; urn: string; name: string };

/**
 * The Company Pages the signed-in member administers, with their names. rw_organization_admin is what grants access to
 * organizationAcls. A Page whose name cannot be read keeps its number, so it can still be chosen.
 */
export async function listMyLinkedinPages(settings: IntegrationSettings): Promise<LinkedinPage[]> {
  const aclsUrl = "https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=100";
  const aclsResponse = await fetchLinkedinWithAutoRefresh(settings, aclsUrl);
  const aclsPayload = await aclsResponse.json().catch(() => null) as {
    elements?: Array<{ organization?: string }>;
    message?: string;
  } | null;
  if (!aclsResponse.ok) throw new Error(aclsPayload?.message || "Unable to list managed LinkedIn Company Pages");

  const urns = [...new Set((aclsPayload?.elements || []).map((item) => item.organization || "").filter(Boolean))];
  return Promise.all(urns.map(async (urn) => {
    const id = urn.split(":").pop() || "";
    const response = await fetchLinkedinWithAutoRefresh(settings, `https://api.linkedin.com/rest/organizations/${id}`).catch(() => null);
    const payload = response?.ok ? await response.json().catch(() => null) as { localizedName?: string } | null : null;
    return { id, urn, name: payload?.localizedName || `LinkedIn ${id}` };
  }));
}

export async function listRecentPostUrns(settings: IntegrationSettings, orgUrn: string, count = 10): Promise<string[]> {
  const url = new URL("https://api.linkedin.com/rest/posts");
  url.searchParams.set("q", "author");
  url.searchParams.set("author", orgUrn);
  url.searchParams.set("count", String(count));
  const response = await fetchLinkedinWithAutoRefresh(settings, url, { headers: { "X-RestLi-Method": "FINDER" } });
  const payload = await response.json().catch(() => null) as {
    elements?: Array<{ id?: string }>;
    message?: string;
  } | null;
  if (!response.ok) throw new Error(payload?.message || "Unable to list recent LinkedIn posts");
  return (payload?.elements || []).map((item) => item.id || "").filter(Boolean);
}

export type LinkedinComment = {
  commentId: string;
  actorUrn: string;
  actorName: string;
  text: string;
  createdAt: string;
  postUrn: string;
};

export async function listPostComments(settings: IntegrationSettings, postUrn: string, count = 20): Promise<LinkedinComment[]> {
  const encodedPostUrn = encodeURIComponent(postUrn);
  const url = new URL(`https://api.linkedin.com/rest/socialActions/${encodedPostUrn}/comments`);
  url.searchParams.set("count", String(count));
  const response = await fetchLinkedinWithAutoRefresh(settings, url);
  const payload = await response.json().catch(() => null) as {
    elements?: Array<{
      commentUrn?: string;
      $URN?: string;
      object?: string;
      actor?: string;
      message?: { text?: string };
      created?: { time?: number };
    }>;
    message?: string;
  } | null;
  // Comments can be disabled per-post, or a post can have none yet - both
  // are normal states, not failures (mirrors the YouTube 403/404 handling).
  // A 403 is also what a missing permission looks like, so it is logged: otherwise comments just never arrive.
  if (!response.ok) {
    if (response.status === 403) console.warn("LinkedIn refused the comments of a post", { postUrn, message: payload?.message });
    if (response.status === 403 || response.status === 404) return [];
    throw new Error(payload?.message || "Unable to list LinkedIn comments");
  }

  // Without its URN a comment can be neither stored apart from the others nor replied to.
  return (payload?.elements || []).filter((item) => item.commentUrn || item.$URN).map((item) => ({
    commentId: item.commentUrn || item.$URN || "",
    actorUrn: item.actor || "",
    actorName: "", // Resolving a member/org display name needs a separate lookup by actorUrn - not fetched eagerly to keep the polling cron cheap.
    text: item.message?.text || "",
    createdAt: item.created?.time ? new Date(item.created.time).toISOString() : "",
    postUrn
  }));
}

/** A member's display name, or "" when they limit who sees their profile. Never store it (lib/linkedin-names.ts). */
export async function getMemberName(settings: IntegrationSettings, memberUrn: string): Promise<string> {
  const id = memberUrn.replace(/^urn:li:person:/, "");
  if (!/^[\w-]+$/.test(id)) return "";
  const response = await fetchLinkedinWithAutoRefresh(settings, `https://api.linkedin.com/v2/people/(id:${id})`, { signal: AbortSignal.timeout(8_000) });
  const payload = await response.json().catch(() => null) as { localizedFirstName?: string; localizedLastName?: string; message?: string } | null;
  if (!response.ok) throw new Error(`${response.status} ${payload?.message || ""}`.trim());
  // LinkedIn answers "private" for a member who hides their name.
  const parts = [payload?.localizedFirstName, payload?.localizedLastName].map((part) => part?.trim() || "").filter((part) => part && part.toLowerCase() !== "private");
  return parts.join(" ");
}

export async function postCommentReply(settings: IntegrationSettings, orgUrn: string, postUrn: string, parentCommentUrn: string, text: string) {
  // A reply is posted under the comment itself. Its URN has parentheses, which Rest.li reads as syntax unless encoded.
  const encodedCommentUrn = encodeURIComponent(parentCommentUrn).replace(/\(/g, "%28").replace(/\)/g, "%29");
  const response = await fetchLinkedinWithAutoRefresh(
    settings,
    `https://api.linkedin.com/rest/socialActions/${encodedCommentUrn}/comments`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor: orgUrn, object: postUrn, parentComment: parentCommentUrn, message: { text } })
    }
  );
  const payload = await response.json().catch(() => null) as { message?: string } | null;
  if (!response.ok) throw new Error(payload?.message || "Unable to reply to the LinkedIn comment");
  return payload;
}
