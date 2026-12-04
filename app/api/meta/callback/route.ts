import { subscribeInstagramWebhooks } from "../../../../lib/instagram-webhooks";
import { channelUsedByOtherProject } from "../../../../lib/workspaces/channels";
import { NextRequest, NextResponse } from "next/server";
import { whatsappApiNumberBlockedMessage } from "../../../../lib/plan-access-server";
import { ensureWhatsAppNumberRegistered } from "../../../../lib/whatsapp-registration";
import { findBusinessAppPhone, forgetBusinessAppConnection, startBusinessAppConnection } from "../../../../lib/whatsapp-coexistence";
import { getIntegrationSettings } from "../../../../lib/database";
import { getCurrentUser } from "../../../../lib/auth";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { prisma } from "../../../../lib/prisma";
import { encryptSecret } from "../../../../lib/secret-storage";
import { syncMetaTemplates } from "../../../../lib/meta-templates";
import { verifyOAuthState } from "../../../../lib/oauth-state";
import { getAppOrigin } from "../../../../lib/app-url";
import { popupCloseHtml } from "../../../../lib/popup-close";
import { logAdminAction, getTenantCompanyName } from "../../../../lib/subscriptions";
import { ensureOpenerTemplate } from "../../../../lib/opener-template";
import { exchangeCodeForLongLivedToken, saveMetaAdsSettings } from "../../../../lib/meta-events";
import { metaLeadsAppId } from "../../../../lib/meta-leads-app";

const techProviderMetaAppId = "1296230909161568";
// Must match techProviderInstagramAppId in app/api/meta/connect/route.ts -
// this is Instagram's own App ID under "API setup with Instagram login" on
// the "Linkly int" app, distinct from that same app's main Facebook App ID
// (techProviderMetaAppId is a *different* Meta app entirely, WhatsApp's).
const techProviderInstagramAppId = "1384578340228125";

async function exchangeInstagramLongLivedToken(shortLivedToken: string, appSecret: string) {
  if (!shortLivedToken || !appSecret) return shortLivedToken;

  const url = new URL("https://graph.instagram.com/access_token");
  url.searchParams.set("grant_type", "ig_exchange_token");
  url.searchParams.set("client_secret", appSecret);
  url.searchParams.set("access_token", shortLivedToken);

  const response = await fetch(url);
  const payload = await response.json().catch(() => null) as { access_token?: string } | null;

  if (!response.ok || !payload?.access_token) {
    console.error("Instagram long-lived token exchange failed", payload);
    return shortLivedToken;
  }

  return payload.access_token;
}

async function exchangeWhatsAppCodeForToken(appId: string, appSecret: string, code: string) {
  if (!appId || !appSecret || !code) {
    return { token: "", error: `missing ${!appId ? "appId" : !appSecret ? "appSecret" : "code"}` };
  }

  // The code from FB.login()'s popup-based Embedded Signup is not tied to a
  // redirect_uri (no browser redirect ever happens), so this exchange must
  // NOT send redirect_uri — doing so causes Meta to reject the code and the
  // exchange silently returns no access_token.
  const url = new URL("https://graph.facebook.com/v22.0/oauth/access_token");
  url.searchParams.set("client_id", appId);
  url.searchParams.set("client_secret", appSecret);
  url.searchParams.set("code", code);

  const response = await fetch(url);
  const payload = await response.json().catch(() => null) as {
    access_token?: string;
    error?: { message?: string };
  } | null;

  if (!response.ok || !payload?.access_token) {
    console.error("WhatsApp embedded signup token exchange failed", payload);
    return { token: "", error: payload?.error?.message || `http ${response.status}` };
  }

  return { token: payload.access_token, error: "" };
}

async function fetchWhatsAppPhoneDetails(phoneNumberId: string, accessToken: string) {
  if (!phoneNumberId || !accessToken) return null;

  const url = new URL(`https://graph.facebook.com/v22.0/${phoneNumberId}`);
  url.searchParams.set("fields", "id,display_phone_number,verified_name");
  url.searchParams.set("access_token", accessToken);

  const response = await fetch(url);
  const payload = await response.json().catch(() => null) as {
    display_phone_number?: string;
    verified_name?: string;
    error?: { message?: string };
  } | null;

  if (!response.ok) {
    console.error("WhatsApp phone details fetch failed", payload);
    return null;
  }

  return payload;
}

async function fetchWhatsAppBusinessDetails(wabaId: string, accessToken: string) {
  if (!wabaId || !accessToken) return null;

  const url = new URL(`https://graph.facebook.com/v22.0/${wabaId}`);
  url.searchParams.set("fields", "id,name");
  url.searchParams.set("access_token", accessToken);

  const response = await fetch(url);
  const payload = await response.json().catch(() => null) as {
    name?: string;
    error?: { message?: string };
  } | null;

  if (!response.ok) {
    console.error("WhatsApp business details fetch failed", payload);
    return null;
  }

  return payload;
}

function closePopupAndRedirect(origin: string, redirectPath: string) {
  return new NextResponse(
    popupCloseHtml(origin, "تم. سيتم إغلاق النافذة...", { type: "audiencew:meta-connected" }, redirectPath),
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  );
}

async function subscribeWhatsAppBusinessAccount(wabaId: string, accessToken: string) {
  if (!wabaId || !accessToken) return;

  const url = new URL(`https://graph.facebook.com/v22.0/${wabaId}/subscribed_apps`);
  url.searchParams.set("access_token", accessToken);

  const response = await fetch(url, { method: "POST" });
  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    console.error("WhatsApp business webhook subscription failed", payload);
  }
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const stateValues = verifyOAuthState(searchParams.get("state"), "meta", request.cookies.get("audiencew_meta_state")?.value);
  const requestedChannelParam = searchParams.get("channel") || "";
  const requestedChannel = stateValues?.channel || requestedChannelParam || "";
  const channel = requestedChannel === "instagram" || requestedChannel === "facebook" || requestedChannel === "meta_leads" ? requestedChannel : "whatsapp";
  const user = await getCurrentUser();
  const wantsJson = request.headers.get("accept")?.includes("application/json");

  const wabaId = searchParams.get("waba_id") || searchParams.get("whatsapp_business_account_id") || "";
  const phoneNumberId = searchParams.get("phone_number_id") || "";
  const businessId = searchParams.get("business_id") || "";
  const phoneNumber = searchParams.get("phone_number") || "";
  const code = searchParams.get("code") || "";

  // Any of these params (not just `code`) is enough to drive the WhatsApp
  // branch below into overwriting the tenant's WABA/phone binding using its
  // existing access token - so all of them, not only `code`, must be behind
  // a verified CSRF state. Without this, a plain GET like
  // ?channel=whatsapp&waba_id=X&phone_number_id=Y (no code, no state) would
  // silently rebind a logged-in victim's WhatsApp number to an attacker's.
  if (!stateValues && (code || wabaId || phoneNumberId || businessId)) {
    if (wantsJson) return NextResponse.json({ ok: false, error: "تعذر التحقق من طلب الربط" }, { status: 400 });
    return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=invalid-state&view=settings");
  }

  if (!user) {
    if (wantsJson) return NextResponse.json({ ok: false, error: "يلزم تسجيل الدخول" }, { status: 401 });
    return NextResponse.redirect(new URL("/login", getAppOrigin(request)));
  }
  if (!(await userHasViewPermission(user, "settings"))) {
    if (wantsJson) return NextResponse.json({ ok: false, error: "لا تملك صلاحية الوصول لإعدادات القنوات" }, { status: 403 });
    return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=forbidden&view=settings");
  }

  // "Sign in with Meta" to pick the ad account and dataset (pixel) for conversion events.
  // Handled before the channel logic below because it has no integration-settings row.
  if (stateValues?.channel === "meta_ads") {
    if (user.role !== "مالك الحساب") {
      return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=forbidden&view=integrations");
    }
    let outcome = "meta-ads-failed";
    if (code) {
      const exchanged = await exchangeCodeForLongLivedToken(code, `${getAppOrigin(request)}/api/meta/callback`);
      if ("token" in exchanged) {
        await saveMetaAdsSettings(user.tenantId, { accessToken: exchanged.token, tokenKind: "oauth", tokenExpiresAt: exchanged.expiresAt });
        outcome = "meta-ads-connected";
      }
    } else if (searchParams.get("error")) {
      outcome = "meta-ads-denied";
    }
    const adsResponse = closePopupAndRedirect(getAppOrigin(request), `/dashboard?meta=${outcome}&view=integrations`);
    adsResponse.cookies.delete("audiencew_meta_state");
    return adsResponse;
  }

  const settings = await getIntegrationSettings(channel, user.tenantId);

  if (channel === "instagram" && code) {
    // Direct Instagram login ("API setup with Instagram login") - a
    // separate token-exchange endpoint and its own App ID/secret, distinct
    // from the Facebook-based flows below. No Facebook Page involved.
    const appId = techProviderInstagramAppId;
    const appSecret = process.env.INSTAGRAM_APP_SECRET || "";
    const redirectUri = `${getAppOrigin(request)}/api/meta/callback`;
    let instagramSubscription: Awaited<ReturnType<typeof subscribeInstagramWebhooks>> | null = null;

    if (appId && appSecret) {
      const tokenForm = new URLSearchParams();
      tokenForm.set("client_id", appId);
      tokenForm.set("client_secret", appSecret);
      tokenForm.set("grant_type", "authorization_code");
      tokenForm.set("redirect_uri", redirectUri);
      tokenForm.set("code", code);

      const tokenResponse = await fetch("https://api.instagram.com/oauth/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: tokenForm
      });
      const tokenPayload = await tokenResponse.json().catch(() => null) as {
        access_token?: string;
        user_id?: string | number;
      } | null;
      const accessToken = tokenPayload?.access_token || "";

      if (tokenResponse.ok && accessToken) {
        const longLivedAccessToken = await exchangeInstagramLongLivedToken(accessToken, appSecret);
        const accountsUrl = new URL("https://graph.instagram.com/v22.0/me");
        accountsUrl.searchParams.set("fields", "user_id,username,name,account_type");
        accountsUrl.searchParams.set("access_token", longLivedAccessToken);
        const accountsResponse = await fetch(accountsUrl);
        const accountsPayload = await accountsResponse.json().catch(() => null) as {
          user_id?: string | number;
          username?: string;
          name?: string;
          account_type?: string;
        } | null;
        const instagramId = String(accountsPayload?.user_id || tokenPayload?.user_id || "");
        // One channel belongs to one project of a multi-project account.
        const instagramUsedBy = instagramId ? await channelUsedByOtherProject(user.tenantId, { wabaId: instagramId }) : null;
        if (instagramUsedBy) {
      if (wantsJson) return NextResponse.json({ ok: false, error: `هذه القناة مرتبطة بمساحة عمل "${instagramUsedBy}" في حسابك. افصلها منه أولًا.` }, { status: 409 });
      return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=channel-in-use&view=settings");
        }

        await prisma.integrationSetting.updateMany({
          where: { id: settings.id, tenantId: user.tenantId },
          data: {
            status: instagramId ? "connected" : "pending",
            businessName: accountsPayload?.account_type || settings.businessName,
            wabaName: accountsPayload?.username || accountsPayload?.name || settings.wabaName,
            wabaId: instagramId || settings.wabaId,
            accessToken: encryptSecret(longLivedAccessToken),
            updatedAt: new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: "Asia/Riyadh",
              numberingSystem: "latn",
              calendar: "gregory"
            }).format(new Date())
          }
        });
        if (instagramId) instagramSubscription = await subscribeInstagramWebhooks(instagramId, longLivedAccessToken);
      } else {
        console.error("Instagram token exchange failed", tokenPayload);
      }
    } else {
      await prisma.integrationSetting.updateMany({
        where: { id: settings.id, tenantId: user.tenantId },
        data: {
          status: "pending",
          updatedAt: new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "Asia/Riyadh",
            numberingSystem: "latn",
            calendar: "gregory"
          }).format(new Date())
        }
      });
    }

    // Without subscribing the account to the app's webhooks no message ever arrives, so it is part of connecting.
    const subscribed = instagramSubscription;
    await logAdminAction(user.tenantId, await getTenantCompanyName(user.tenantId), `تم ربط قناة إنستغرام بواسطة ${user.name}.${subscribed ? (subscribed.ok ? ` فُعّل استقبال: ${subscribed.fields}${subscribed.fields.includes("comments") ? "" : " (بدون التعليقات: فعّل حقل comments في لوحة تطبيق Meta)"}.` : ` تعذر تفعيل استقبال الرسائل: ${subscribed.error}`) : ""}`, subscribed && (!subscribed.ok || !subscribed.fields.includes("comments")) ? "تنبيه" : "معلومة", "التكاملات");

    const response = closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=instagram-callback&view=settings");
    response.cookies.delete("audiencew_meta_state");
    return response;
  }

  if ((channel === "facebook" || channel === "meta_leads") && code) {
    // Must match the client_id actually sent to facebook.com/dialog/oauth in
    // /api/meta/connect (Linkly's WhatsApp tech-provider app, not the
    // Instagram-only app_id that used to live in settings.appId).
    // Lead Ads has its own Meta app and secret (lib/meta-leads-app.ts); Messenger stays on the tech-provider app.
    const appId = channel === "meta_leads" ? metaLeadsAppId : techProviderMetaAppId;
    const appSecret = (channel === "meta_leads" ? process.env.META_LEADS_APP_SECRET : process.env.WHATSAPP_META_APP_SECRET) || "";
    if (channel === "meta_leads" && !appSecret) {
      console.error("META_LEADS_APP_SECRET is not set: the Lead Ads connection cannot finish");
      if (wantsJson) return NextResponse.json({ ok: false, error: "ربط نماذج ميتا غير مكتمل الإعداد على الخادم." }, { status: 500 });
      return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=leads-not-configured&view=integrations");
    }
    const redirectUri = `${getAppOrigin(request)}/api/meta/callback`;
    // Kept as two entirely separate IntegrationSetting rows/connections
    // (see app/api/meta/connect) rather than sharing the Messenger
    // connection's Page token - subscribing this Page to "leadgen" must not
    // depend on, or implicitly flip on, the still-locked Messenger channel.
    const subscribedFields = channel === "meta_leads"
      ? "leadgen"
      : "messages,messaging_postbacks,message_deliveries,message_reads";

    if (appId && appSecret) {
      const tokenUrl = new URL("https://graph.facebook.com/v22.0/oauth/access_token");
      tokenUrl.searchParams.set("client_id", appId);
      tokenUrl.searchParams.set("client_secret", appSecret);
      tokenUrl.searchParams.set("redirect_uri", redirectUri);
      tokenUrl.searchParams.set("code", code);

      const tokenResponse = await fetch(tokenUrl);
      const tokenPayload = await tokenResponse.json().catch(() => null) as {
        access_token?: string;
        error?: { message?: string };
      } | null;
      const userAccessToken = tokenPayload?.access_token || "";

      if (channel === "meta_leads" && !(tokenResponse.ok && userAccessToken)) {
        console.error("Meta Leads token exchange failed", { status: tokenResponse.status, error: tokenPayload?.error });
        return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=leads-token-error&view=integrations");
      }

      if (tokenResponse.ok && userAccessToken) {
        const pagesUrl = new URL("https://graph.facebook.com/v22.0/me/accounts");
        pagesUrl.searchParams.set("fields", "id,name,access_token");
        pagesUrl.searchParams.set("access_token", userAccessToken);
        const pagesResponse = await fetch(pagesUrl);
        const pagesPayload = await pagesResponse.json().catch(() => null) as {
          data?: Array<{ id?: string; name?: string; access_token?: string }>;
        } | null;
        let page = pagesPayload?.data?.find((item) => item.id && item.access_token);
        if (!page && channel === "meta_leads") {
          // Facebook Login for Business grants Pages as chosen assets, which /me/accounts may not list.
          // Read the chosen Page ids from the token's granular scopes and fetch each Page's own token.
          const debugUrl = new URL("https://graph.facebook.com/v22.0/debug_token");
          debugUrl.searchParams.set("input_token", userAccessToken);
          debugUrl.searchParams.set("access_token", `${appId}|${appSecret}`);
          const debug = await fetch(debugUrl).then((r) => r.json()).catch(() => null) as { data?: { granular_scopes?: Array<{ scope?: string; target_ids?: string[] }> } } | null;
          const pageIds = (debug?.data?.granular_scopes || [])
            .filter((entry) => entry.scope === "pages_show_list" || entry.scope === "leads_retrieval" || entry.scope === "pages_manage_metadata")
            .flatMap((entry) => entry.target_ids || []);
          for (const pageId of Array.from(new Set(pageIds))) {
            const pageUrl = new URL(`https://graph.facebook.com/v22.0/${pageId}`);
            pageUrl.searchParams.set("fields", "id,name,access_token");
            pageUrl.searchParams.set("access_token", userAccessToken);
            const found = await fetch(pageUrl).then((r) => r.json()).catch(() => null) as { id?: string; name?: string; access_token?: string } | null;
            if (found?.id && found.access_token) {
              page = found;
              break;
            }
          }
          if (!page) console.error("Meta Leads connect: debug_token granular scopes", { scopes: debug?.data?.granular_scopes?.map((entry) => `${entry.scope}:${entry.target_ids?.length ?? 0}`) });
        }
        if (channel === "meta_leads" && !page) {
          // Log what Meta granted (permission names only, never tokens) so a missing Page is diagnosable.
          const permsUrl = new URL("https://graph.facebook.com/v22.0/me/permissions");
          permsUrl.searchParams.set("access_token", userAccessToken);
          const perms = await fetch(permsUrl).then((r) => r.json()).catch(() => null) as { data?: Array<{ permission?: string; status?: string }> } | null;
          console.error("Meta Leads connect: no Page returned by /me/accounts", {
            pages: pagesPayload?.data?.length ?? 0,
            pagesError: (pagesPayload as { error?: unknown } | null)?.error,
            permissions: perms?.data?.map((item) => `${item.permission}:${item.status}`)
          });
          return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=leads-no-page&view=integrations");
        }

        const pageUsedBy = page?.id ? await channelUsedByOtherProject(user.tenantId, { wabaId: page.id }) : null;
        if (pageUsedBy) {
      if (wantsJson) return NextResponse.json({ ok: false, error: `هذه القناة مرتبطة بمساحة عمل "${pageUsedBy}" في حسابك. افصلها منه أولًا.` }, { status: 409 });
      return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=channel-in-use&view=settings");
        }

        if (page?.id && page.access_token) {
          const subscribedUrl = new URL(`https://graph.facebook.com/v22.0/${page.id}/subscribed_apps`);
          subscribedUrl.searchParams.set("subscribed_fields", subscribedFields);
          subscribedUrl.searchParams.set("access_token", page.access_token);
          const subscribedResponse = await fetch(subscribedUrl, { method: "POST" });
          const subscribedPayload = await subscribedResponse.json().catch(() => null);
          if (!subscribedResponse.ok) {
            console.error("Facebook page webhook subscription failed", subscribedPayload);
          }

          await prisma.integrationSetting.updateMany({
            where: { id: settings.id, tenantId: user.tenantId },
            data: {
              status: "connected",
              businessName: "Facebook",
              wabaName: page.name || settings.wabaName,
              phoneNumber: page.name || settings.phoneNumber,
              wabaId: page.id,
              accessToken: encryptSecret(page.access_token),
              updatedAt: new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: "Asia/Riyadh",
                numberingSystem: "latn",
                calendar: "gregory"
              }).format(new Date())
            }
          });
        }
      }
    }

    await logAdminAction(user.tenantId, await getTenantCompanyName(user.tenantId), `تم ربط قناة ${channel === "meta_leads" ? "نماذج العملاء المحتملين (Meta Leads)" : "فيسبوك"} بواسطة ${user.name}.`, "معلومة", "التكاملات");

    const redirectView = channel === "meta_leads" ? "integrations" : "settings";
    const response = closePopupAndRedirect(getAppOrigin(request), `/dashboard?meta=facebook-callback&view=${redirectView}`);
    response.cookies.delete("audiencew_meta_state");
    return response;
  }

  if (channel === "whatsapp" && (wabaId || phoneNumberId || businessId || code)) {
    // WhatsApp always uses Linkly's own tech-provider Meta app (see
    // techProviderMetaAppId above), which is a different Meta app from the
    // per-tenant Instagram/Facebook app — so it needs its own app secret,
    // never META_APP_SECRET/FACEBOOK_APP_SECRET (those belong to the
    // Instagram app and caused "Error validating client secret").
    const appSecret = process.env.WHATSAPP_META_APP_SECRET || "";
    const appId = techProviderMetaAppId;
    const exchangeResult = code ? await exchangeWhatsAppCodeForToken(appId, appSecret, code) : { token: settings.accessToken, error: "" };
    const accessToken = exchangeResult.token;
    const effectiveWabaId = wabaId || settings.wabaId;
    // A number kept in the WhatsApp Business app: Meta only reports the account, so the number is looked up on it -
    // never taken from an earlier connection.
    const businessApp = searchParams.get("business_app") === "1";
    // A number already connected may sign in again whatever the package; only a new API connection is judged.
    const reconnecting = settings.status === "connected" && Boolean(settings.phoneNumberId) && (!phoneNumberId || phoneNumberId === settings.phoneNumberId);
    const planBlock = !businessApp && (code || phoneNumberId) && !reconnecting ? await whatsappApiNumberBlockedMessage(user.tenantId) : null;
    if (planBlock) {
      if (wantsJson) return NextResponse.json({ ok: false, error: planBlock }, { status: 403 });
      return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=api-number-plan&view=settings");
    }
    const businessAppPhone = businessApp && accessToken && wabaId ? await findBusinessAppPhone(wabaId, accessToken) : null;
    if (businessApp && !businessAppPhone) {
      const message = "تم الدخول إلى Meta لكن تعذر العثور على رقم تطبيق واتساب للأعمال. أعد المحاولة بعد دقائق.";
      if (wantsJson) return NextResponse.json({ ok: false, error: message }, { status: 502 });
      return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=business-app-no-number&view=settings");
    }
    const effectivePhoneNumberId = businessAppPhone?.id || phoneNumberId || settings.phoneNumberId;
    // One channel belongs to one project of a multi-project account.
    const usedBy = await channelUsedByOtherProject(user.tenantId, { phoneNumberId: effectivePhoneNumberId, wabaId: effectiveWabaId });
    if (usedBy) {
      if (wantsJson) return NextResponse.json({ ok: false, error: `هذه القناة مرتبطة بمساحة عمل "${usedBy}" في حسابك. افصلها منه أولًا.` }, { status: 409 });
      return closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=channel-in-use&view=settings");
    }
    const phoneDetails = accessToken ? await fetchWhatsAppPhoneDetails(effectivePhoneNumberId, accessToken) : null;
    const businessDetails = accessToken ? await fetchWhatsAppBusinessDetails(effectiveWabaId, accessToken) : null;

    if (accessToken && effectiveWabaId) {
      await subscribeWhatsAppBusinessAccount(effectiveWabaId, accessToken);
    }

    // Moves the number from Pending to Connected right away (the connect flow must not depend on it succeeding).
    // A Business app number is already set up and must not be registered.
    if (!businessApp && accessToken && effectivePhoneNumberId) {
      if (phoneNumberId) await forgetBusinessAppConnection(phoneNumberId);
      await ensureWhatsAppNumberRegistered({ tenantId: user.tenantId, phoneNumberId: effectivePhoneNumberId, accessToken });
    }

    // Diagnostic trail for "(#200) no permission to send" reports: which business accounts this
    // token is actually authorised on, next to the one the signup reported. No secrets are logged.
    if (accessToken && appSecret) {
      void fetch(`https://graph.facebook.com/v22.0/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`, { signal: AbortSignal.timeout(8000) })
        .then((response) => response.json())
        .then((payload: { data?: { is_valid?: boolean; scopes?: string[]; granular_scopes?: Array<{ scope?: string; target_ids?: string[] }> } }) => {
          const targets = payload.data?.granular_scopes?.find((scope) => scope.scope === "whatsapp_business_messaging")?.target_ids ?? [];
          console.warn("WhatsApp connect token check", { tenantId: user.tenantId, reportedWabaId: effectiveWabaId, reportedPhoneNumberId: effectivePhoneNumberId, valid: payload.data?.is_valid, scopes: payload.data?.scopes, messagingTargets: targets, reportedWabaCovered: targets.includes(effectiveWabaId) });
        })
        .catch(() => undefined);
    }

    await prisma.integrationSetting.updateMany({
      where: { id: settings.id, tenantId: user.tenantId },
      data: {
        status: effectiveWabaId && effectivePhoneNumberId && accessToken ? "connected" : "pending",
        businessName: businessId || settings.businessName,
        wabaName: phoneDetails?.verified_name || businessDetails?.name || settings.wabaName,
        wabaId: effectiveWabaId,
        phoneNumberId: effectivePhoneNumberId,
        phoneNumber: phoneDetails?.display_phone_number || phoneNumber || settings.phoneNumber,
        accessToken: encryptSecret(accessToken || settings.accessToken),
        updatedAt: new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Asia/Riyadh",
          numberingSystem: "latn",
          calendar: "gregory"
        }).format(new Date())
      }
    });

    if (businessApp && accessToken && effectiveWabaId && effectivePhoneNumberId) {
      // After the number is saved, so the contacts and chats Meta sends back find their workspace.
      await startBusinessAppConnection({ tenantId: user.tenantId, phoneNumberId: effectivePhoneNumberId, wabaId: effectiveWabaId, accessToken })
        .catch((error) => console.error("Starting the Business app sync failed", error));
    }

    if (accessToken && effectiveWabaId) {
      // Pulls in any templates already approved on the WABA (including
      // Meta's built-in "hello_world" sample every account gets by default)
      // so a freshly connected tenant has a usable template immediately.
      await syncMetaTemplates(user.tenantId, effectiveWabaId, accessToken).catch(() => null);
    }

    if (effectiveWabaId && effectivePhoneNumberId && accessToken) {
      // Right after connecting, submit the built-in "open the chat" welcome
      // template to Meta for this workspace (lib/opener-template.ts). Best
      // effort: the cron tick retries if this fails, so it never blocks the connection.
      await ensureOpenerTemplate(user.tenantId).catch((error) => console.error("Opener template provisioning failed after connect", error));
      await logAdminAction(user.tenantId, await getTenantCompanyName(user.tenantId), `تم ربط قناة واتساب بواسطة ${user.name}.`, "معلومة", "التكاملات");
    }

    if (wantsJson) {
      const response = NextResponse.json({
        ok: true,
        connected: Boolean(effectiveWabaId && effectivePhoneNumberId && accessToken),
        message: exchangeResult.error ? "تعذر إكمال تبادل رمز Meta" : undefined
      });
      response.cookies.delete("audiencew_meta_state");
      return response;
    }
  }

  if (wantsJson) {
    const response = NextResponse.json({ ok: true });
    response.cookies.delete("audiencew_meta_state");
    return response;
  }

  const response = closePopupAndRedirect(getAppOrigin(request), "/dashboard?meta=callback&view=settings");
  response.cookies.delete("audiencew_meta_state");
  return response;
}
