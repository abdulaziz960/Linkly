import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin } from "../../../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../../../lib/admin-audit";
import { getAppOrigin } from "../../../../../../lib/app-url";
import { safeEqual } from "../../../../../../lib/oauth-state";
import { MEETING_GOOGLE_SCOPE, meetingGoogleClient, meetingGoogleRedirectUri, saveGoogleConnection } from "../../../../../../lib/meeting-google";

export const runtime = "nodejs";

/** The address in the identity token Google returns directly to the server (so its signature need not be checked). */
function emailOf(idToken: string | undefined) {
  try {
    const payload = JSON.parse(Buffer.from(String(idToken).split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: string };
    return typeof payload.email === "string" ? payload.email : "";
  } catch {
    return "";
  }
}

export async function GET(request: NextRequest) {
  const back = new URL("/linkly-admin007/meetings", getAppOrigin(request));
  const done = (result: string) => {
    back.searchParams.set("google", result);
    const response = NextResponse.redirect(back);
    response.cookies.delete("linkly_meeting_google_state");
    return response;
  };
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const saved = request.cookies.get("linkly_meeting_google_state")?.value;
  if (!code || !state || !saved || !safeEqual(state, saved)) return done("failed");
  const admin = await requirePlatformAdmin("team");
  if (!admin) return done("forbidden");
  const client = meetingGoogleClient();
  if (!client) return done("unavailable");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: meetingGoogleRedirectUri(request), grant_type: "authorization_code" })
  }).catch(() => null);
  const payload = await response?.json().catch(() => null) as { refresh_token?: string; scope?: string; id_token?: string } | null;
  if (!response?.ok || !payload?.refresh_token) return done("failed");
  // Google lets the person untick a permission; without the calendar one no meeting can be made.
  if (!String(payload.scope ?? "").split(" ").includes(MEETING_GOOGLE_SCOPE)) return done("no-permission");
  const email = emailOf(payload.id_token);
  await saveGoogleConnection(payload.refresh_token, email);
  await recordAdminAction(admin, "connect-meeting-google", { type: "meetings", id: "google" }, JSON.stringify({ subject: email }));
  return done("connected");
}
