import { NextRequest, NextResponse } from "next/server";
import { getIntegrationSettings } from "../../../../lib/database";
import { getCurrentUser } from "../../../../lib/auth";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { getLinkedinRedirectUri, linkedinClientId, linkedinClientSecret, listMyLinkedinPages } from "../../../../lib/linkedin";
import { selectLinkedinPage, waitForLinkedinPage } from "../../../../lib/linkedin-pages";
import { prisma } from "../../../../lib/prisma";
import { encryptSecret } from "../../../../lib/secret-storage";
import { getAppOrigin } from "../../../../lib/app-url";
import { safeEqual } from "../../../../lib/oauth-state";
import { logAdminAction, getTenantCompanyName } from "../../../../lib/subscriptions";

export const runtime = "nodejs";

type LinkedinTokenPayload = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

function updatedAt() {
  return new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Riyadh",
    numberingSystem: "latn",
    calendar: "gregory"
  }).format(new Date());
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const savedState = request.cookies.get("audiencew_linkedin_state")?.value;
  const redirectTo = new URL("/dashboard", getAppOrigin(request));
  redirectTo.searchParams.set("view", "settings");
  redirectTo.searchParams.set("channel", "linkedin");

  if (!code || !state || !savedState || !safeEqual(state, savedState)) {
    redirectTo.searchParams.set("linkedin", "invalid-state");
    return NextResponse.redirect(redirectTo);
  }

  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", getAppOrigin(request)));
  if (!(await userHasViewPermission(user, "settings"))) {
    redirectTo.searchParams.set("linkedin", "forbidden");
    return NextResponse.redirect(redirectTo);
  }

  const clientId = linkedinClientId();
  const clientSecret = linkedinClientSecret();
  if (!clientId || !clientSecret) {
    redirectTo.searchParams.set("linkedin", "missing-credentials");
    return NextResponse.redirect(redirectTo);
  }

  const settings = await getIntegrationSettings("linkedin", user.tenantId);
  const redirectUri = getLinkedinRedirectUri(request);
  const tokenResponse = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code"
    })
  });
  const tokenPayload = await tokenResponse.json().catch(() => null) as LinkedinTokenPayload | null;

  if (!tokenResponse.ok || !tokenPayload?.access_token) {
    redirectTo.searchParams.set("linkedin", "token-error");
    return NextResponse.redirect(redirectTo);
  }

  await prisma.integrationSetting.updateMany({
    where: { id: settings.id, tenantId: user.tenantId },
    data: {
      provider: "linkedin",
      accessToken: encryptSecret(tokenPayload.access_token),
      // LinkedIn only returns a refresh_token if the app has separate
      // "Programmatic Refresh Tokens" approval - falls back to keeping
      // whatever was already stored (usually nothing, on a first connect).
      linkedinRefreshToken: tokenPayload.refresh_token ? encryptSecret(tokenPayload.refresh_token) : settings.linkedinRefreshToken,
      linkedinTokenExpiresAt: new Date(Date.now() + Number(tokenPayload.expires_in || 3600) * 1000).toISOString(),
      updatedAt: updatedAt()
    }
  });

  let status: "connected" | "pending" = "pending";
  let channelInUse = false;
  try {
    const refreshedSettings = await getIntegrationSettings("linkedin", user.tenantId);
    const pages = await listMyLinkedinPages(refreshedSettings);
    // One Page connects by itself; with several, the connected one stays, else the member chooses (LinkedinPagePicker).
    const page = pages.length === 1 ? pages[0] : pages.find((item) => item.id === refreshedSettings.linkedinOrgId);
    if (page) {
      // One channel belongs to one project of a multi-project account.
      if ((await selectLinkedinPage(refreshedSettings, page)).ok) status = "connected";
      else channelInUse = true;
    } else {
      await waitForLinkedinPage(refreshedSettings);
    }
  } catch (error) {
    console.error("LinkedIn callback: failed to read the Pages", error);
  }

  if (status === "connected") {
    await logAdminAction(user.tenantId, await getTenantCompanyName(user.tenantId), `تم ربط قناة لينكد إن بواسطة ${user.name}.`, "معلومة", "التكاملات");
  }

  redirectTo.searchParams.set("linkedin", channelInUse ? "channel-in-use" : status);
  return NextResponse.redirect(redirectTo);
}
