import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { getAppOrigin } from "../../../../lib/app-url";
import { createOAuthState } from "../../../../lib/oauth-state";
import { isChannelAllowedForTenant } from "../../../../lib/plan-channel-access";
import { TIKTOK_ACCOUNT_SCOPES, tiktokAccountsConfigured } from "../../../../lib/tiktok-accounts";
import { tiktokAdsAppId } from "../../../../lib/tiktok-leads";

export const runtime = "nodejs";

const back = (request: NextRequest, result: string) => NextResponse.redirect(new URL(`/dashboard?view=integrations&tiktok_comments=${result}`, getAppOrigin(request)));

/** Sends the TikTok account holder to TikTok to allow Linkly to read and manage the comments on their videos. */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", getAppOrigin(request)));
  if (!(await userHasViewPermission(user, "settings"))) return back(request, "forbidden");
  if (!(await isChannelAllowedForTenant(user.tenantId, "tiktok"))) return back(request, "plan-upgrade-needed");
  if (!tiktokAccountsConfigured()) return back(request, "missing-credentials");

  const oauthState = createOAuthState("tiktok_accounts", { tenantId: user.tenantId });
  const authUrl = new URL("https://www.tiktok.com/v2/auth/authorize");
  authUrl.searchParams.set("client_key", tiktokAdsAppId());
  authUrl.searchParams.set("scope", TIKTOK_ACCOUNT_SCOPES);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("redirect_uri", `${getAppOrigin(request)}/api/tiktok-accounts/callback`);
  authUrl.searchParams.set("state", oauthState.state);

  const response = NextResponse.redirect(authUrl);
  response.cookies.set("audiencew_tiktok_accounts_state", oauthState.nonce, {
    httpOnly: true,
    maxAge: oauthState.maxAgeSeconds,
    path: "/api/tiktok-accounts",
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:"
  });
  return response;
}
