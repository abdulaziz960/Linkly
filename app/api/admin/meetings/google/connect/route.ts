import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requirePlatformAdmin } from "../../../../../../lib/admin-auth";
import { getAppOrigin } from "../../../../../../lib/app-url";
import { MEETING_GOOGLE_SCOPE, meetingGoogleClient, meetingGoogleRedirectUri } from "../../../../../../lib/meeting-google";

export const runtime = "nodejs";

/** Sends a team manager to Google to connect the calendar that meetings are made in. */
export async function GET(request: NextRequest) {
  const back = new URL("/linkly-admin007/meetings", getAppOrigin(request));
  if (!(await requirePlatformAdmin("team"))) {
    back.searchParams.set("google", "forbidden");
    return NextResponse.redirect(back);
  }
  const client = meetingGoogleClient();
  if (!client) {
    back.searchParams.set("google", "unavailable");
    return NextResponse.redirect(back);
  }
  const state = randomBytes(16).toString("hex");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: meetingGoogleRedirectUri(request),
    response_type: "code",
    scope: `openid email ${MEETING_GOOGLE_SCOPE}`,
    access_type: "offline",
    prompt: "select_account consent",
    state
  }).toString();
  const response = NextResponse.redirect(url);
  response.cookies.set("linkly_meeting_google_state", state, { httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/", maxAge: 10 * 60 });
  return response;
}
