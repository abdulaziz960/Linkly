import { deleteLinkedinData } from "../../../../lib/linkedin-data";
import { NextRequest, NextResponse } from "next/server";
import { whatsappApiNumberBlockedMessage } from "../../../../lib/plan-access-server";
import { isBusinessAppNumber } from "../../../../lib/whatsapp-coexistence";
import { channelUsedByOtherProject } from "../../../../lib/workspaces/channels";
import { getIntegrationSettings, getTenantIntegrationId } from "../../../../lib/database";
import { getCurrentUser } from "../../../../lib/auth";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { prisma } from "../../../../lib/prisma";
import { encryptSecret, integrationSecretFields, maskIntegrationSecrets, SECRET_MASK } from "../../../../lib/secret-storage";
import { getAppOrigin } from "../../../../lib/app-url";
import { isValidChannelKey, upgradeNeededMessage } from "../../../../lib/channel-catalog";
import { isChannelAllowedForTenant } from "../../../../lib/plan-channel-access";
import { logAdminAction, getTenantCompanyName } from "../../../../lib/subscriptions";
import { channelNames, type ChannelNameKey } from "../../../channel-names";

const allowedFields = [
  "provider",
  "businessName",
  "wabaName",
  "phoneNumber",
  "phoneNumberId",
  "wabaId",
  "appId",
  "configId",
  "verifyToken",
  "accessToken",
  "xConsumerKey",
  "xConsumerSecret",
  "xBearerToken",
  "xAccessToken",
  "xAccessTokenSecret",
  "googleAccountId",
  "googleLocationId",
  "googleRefreshToken",
  "webhookUrl",
  "leadWelcomeTemplateName"
] as const;

type IntegrationChannel = "whatsapp" | "instagram" | "facebook" | "telegram" | "x" | "google_maps" | "email" | "website" | "tiktok" | "sms" | "youtube" | "linkedin" | "snapchat" | "meta_leads";
type IntegrationField = (typeof allowedFields)[number];
type ConnectionCheck = {
  status: string;
  message: string;
  missingFields: string[];
  verifiedName?: string;
  displayPhoneNumber?: string;
};
const secretFieldSet = new Set<string>(integrationSecretFields);

function serializeSettings<T extends Record<string, unknown>>(settings: T, channel: IntegrationChannel) {
  const masked = maskIntegrationSecrets(settings);
  if (channel === "website" && typeof settings.verifyToken === "string") (masked as Record<string, unknown>).verifyToken = settings.verifyToken;
  return masked;
}

const whatsappRequiredConnectionFields: Array<{ field: IntegrationField; label: string }> = [
  { field: "phoneNumberId", label: "Phone Number ID" },
  { field: "wabaId", label: "WABA ID" },
  { field: "accessToken", label: "Access Token" },
  { field: "verifyToken", label: "Verify Token" },
  { field: "webhookUrl", label: "رابط الويبهوك" }
];

const instagramRequiredConnectionFields: Array<{ field: IntegrationField; label: string }> = [
  { field: "wabaId", label: "Instagram Account ID" },
  { field: "accessToken", label: "Access Token" },
  { field: "verifyToken", label: "Verify Token" },
  { field: "webhookUrl", label: "رابط الويبهوك" }
];

const facebookRequiredConnectionFields: Array<{ field: IntegrationField; label: string }> = [
  { field: "appId", label: "App ID" },
  { field: "wabaId", label: "Facebook Page ID" },
  { field: "accessToken", label: "Page Access Token" },
  { field: "verifyToken", label: "Verify Token" },
  { field: "webhookUrl", label: "رابط الويبهوك" }
];

const telegramRequiredConnectionFields: Array<{ field: IntegrationField; label: string }> = [
  { field: "accessToken", label: "Bot Token" },
  { field: "webhookUrl", label: "رابط الويبهوك" }
];

const xRequiredConnectionFields: Array<{ field: IntegrationField; label: string }> = [
  { field: "appId", label: "Client ID" },
  { field: "configId", label: "Client Secret" },
  { field: "xConsumerSecret", label: "Consumer Secret" },
  { field: "verifyToken", label: "Webhook Secret" },
  { field: "webhookUrl", label: "رابط الويبهوك" }
];

const googleMapsRequiredConnectionFields: Array<{ field: IntegrationField; label: string }> = [
  { field: "appId", label: "Google Client ID" },
  { field: "configId", label: "Google Client Secret" },
  { field: "accessToken", label: "Access Token" },
  { field: "googleRefreshToken", label: "Refresh Token" },
  { field: "googleAccountId", label: "Google Account" },
  { field: "googleLocationId", label: "Google Location" }
];

const emailRequiredConnectionFields: Array<{ field: IntegrationField; label: string }> = [
  { field: "businessName", label: "اسم المرسل" },
  { field: "phoneNumber", label: "بريد الإرسال" },
  { field: "verifyToken", label: "Secret Token" },
  { field: "webhookUrl", label: "رابط الويبهوك" }
];

const tiktokRequiredConnectionFields: Array<{ field: IntegrationField; label: string }> = [
  { field: "appId", label: "App Key" },
  { field: "configId", label: "App Secret" },
  { field: "accessToken", label: "Access Token" }
];

const smsRequiredConnectionFields: Array<{ field: IntegrationField; label: string }> = [
  { field: "accessToken", label: "مفتاح API (تقنيات)" },
  { field: "phoneNumber", label: "اسم المرسل (Sender)" }
];

function getIntegrationChannel(request: NextRequest): IntegrationChannel {
  return toIntegrationChannel(request.nextUrl.searchParams.get("channel"));
}

function toIntegrationChannel(channel: string | null): IntegrationChannel {
  if (channel === "instagram" || channel === "facebook" || channel === "telegram" || channel === "x" || channel === "google_maps" || channel === "email" || channel === "website" || channel === "tiktok" || channel === "sms" || channel === "youtube" || channel === "linkedin" || channel === "snapchat" || channel === "meta_leads") return channel;
  return "whatsapp";
}

function getIntegrationId(channel: IntegrationChannel, tenantId?: string) {
  return getTenantIntegrationId(channel, tenantId);
}

function getMissingConnectionFields(settings: Partial<Record<IntegrationField, string>>, channel: IntegrationChannel) {
  const requiredConnectionFields = channel === "instagram"
    ? instagramRequiredConnectionFields
    : channel === "facebook" || channel === "meta_leads"
      ? facebookRequiredConnectionFields
    : channel === "telegram"
      ? telegramRequiredConnectionFields
      : channel === "x"
        ? xRequiredConnectionFields
        : channel === "google_maps"
          ? googleMapsRequiredConnectionFields
        : channel === "email"
          ? emailRequiredConnectionFields
        : channel === "tiktok"
          ? tiktokRequiredConnectionFields
        : channel === "sms"
          ? smsRequiredConnectionFields
        : whatsappRequiredConnectionFields;

  return requiredConnectionFields
    .filter(({ field }) => !settings[field]?.trim())
    .map(({ label }) => label);
}

async function verifyGoogleMapsConnection(
  settings: Partial<Record<IntegrationField, string>>
): Promise<ConnectionCheck> {
  const hasAppCredentials = Boolean(settings.appId?.trim() && settings.configId?.trim());
  const hasGoogleToken = Boolean(settings.accessToken?.trim() || settings.googleRefreshToken?.trim());
  const hasOAuthConnection = Boolean(
    settings.accessToken?.trim() &&
    settings.googleRefreshToken?.trim() &&
    settings.googleAccountId?.trim() &&
    settings.googleLocationId?.trim()
  );

  if (!hasAppCredentials) {
    return {
      status: "pending",
      message: "غير مكتمل: احفظ Google Client ID و Client Secret أولاً",
      missingFields: ["Google Client ID", "Google Client Secret"]
    };
  }

  if (hasGoogleToken && (!settings.googleAccountId?.trim() || !settings.googleLocationId?.trim())) {
    const reason = settings.phoneNumber?.trim();
    return {
      status: "pending",
      message: reason
        ? `تمت مصادقة Google، لكن تعذر قراءة حساب النشاط أو الموقع: ${reason}`
        : "تمت مصادقة Google، لكن تعذر قراءة حساب النشاط أو الموقع. تأكد أن المشروع حاصل على وصول Google Business Profile API وأن الحساب يملك موقعاً تجارياً.",
      missingFields: ["Google Business Profile access"]
    };
  }

  if (!hasOAuthConnection) {
    return {
      status: "pending",
      message: "تم حفظ بيانات تطبيق Google. اضغط ربط Google لإكمال المصادقة واختيار الموقع.",
      missingFields: ["ربط Google"]
    };
  }

  return {
    status: "connected",
    message: "متصل: تم حفظ حساب خرائط Google والموقع بنجاح",
    missingFields: [],
    verifiedName: settings.wabaName || settings.businessName || "خرائط Google",
    displayPhoneNumber: settings.googleLocationId
  };
}

function getAbsoluteWebhookUrl(request: NextRequest, webhookUrl?: string) {
  const value = webhookUrl?.trim() || "";
  if (value.startsWith("http")) return value;
  return new URL(value || "/api/telegram/webhook", getAppOrigin(request)).toString();
}

async function verifyXConnection(
  settings: Partial<Record<IntegrationField, string>>
): Promise<ConnectionCheck> {
  const missingFields = getMissingConnectionFields(settings, "x");

  if (missingFields.length) {
    return {
      status: "pending",
      message: `غير مكتمل: أكمل ${missingFields.join("، ")}`,
      missingFields
    };
  }

  const accessToken = settings.accessToken?.trim();
  if (!accessToken) {
    return {
      status: "pending",
      message: "تم حفظ تطبيق X. اضغط ربط X لإكمال المصادقة بحسابك.",
      missingFields: []
    };
  }

  try {
    const response = await fetch("https://api.x.com/2/users/me?user.fields=username,name", {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const result = await response.json().catch(() => null) as { data?: { id?: string; username?: string; name?: string } } | null;

    if (!response.ok || !result?.data?.id) {
      return {
        status: "pending",
        message: "انتهت صلاحية ربط X أو تم إلغاؤه. اضغط ربط X لإعادة المصادقة.",
        missingFields: []
      };
    }

    return {
      status: "connected",
      message: "متصل: تم التحقق من حساب X بنجاح",
      missingFields: [],
      verifiedName: result.data.username ? `@${result.data.username}` : result.data.name || settings.wabaName || "X",
      displayPhoneNumber: result.data.id
    };
  } catch {
    return {
      status: "pending",
      message: "تعذر الوصول إلى X للتحقق من الربط",
      missingFields: []
    };
  }
}

async function verifyEmailConnection(
  settings: Partial<Record<IntegrationField, string>>
): Promise<ConnectionCheck> {
  const missingFields = getMissingConnectionFields(settings, "email");

  if (missingFields.length) {
    return {
      status: "pending",
      message: `غير مكتمل: أكمل ${missingFields.join("، ")}`,
      missingFields
    };
  }

  return {
    status: "connected",
    message: "متصل: تم حفظ ربط البريد الإلكتروني بنجاح",
    missingFields: [],
    verifiedName: settings.businessName || "البريد الإلكتروني",
    displayPhoneNumber: settings.phoneNumber
  };
}

async function verifyTikTokConnection(
  settings: Partial<Record<IntegrationField, string>>
): Promise<ConnectionCheck> {
  const missingFields = getMissingConnectionFields(settings, "tiktok");

  if (missingFields.length) {
    return {
      status: "pending",
      message: `غير مكتمل: أكمل ${missingFields.join("، ")}`,
      missingFields
    };
  }

  // TikTok's Business Messaging API requires approved Messaging Partner
  // access before any live call can be verified here - see lib/tiktok-inbox.ts.
  return {
    status: "pending",
    message: "تم حفظ بيانات TikTok.",
    missingFields: [],
    verifiedName: settings.businessName || "TikTok"
  };
}

async function verifySmsConnection(
  settings: Partial<Record<IntegrationField, string>>
): Promise<ConnectionCheck> {
  const missingFields = getMissingConnectionFields(settings, "sms");

  if (missingFields.length) {
    return {
      status: "pending",
      message: `غير مكتمل: أكمل ${missingFields.join("، ")}`,
      missingFields
    };
  }

  // The key is checked against Taqnyat itself (its balance call), so a wrong key is caught when it is saved, not at the first send.
  const { getSmsAccount } = await import("../../../../lib/sms-send");
  const account = await getSmsAccount(String(settings.accessToken).trim());
  if (!account.ok) return { status: "pending", message: `غير مكتمل: ${account.error}`, missingFields: [] };

  return {
    status: "connected",
    message: account.balance === null ? "متصل: تم التحقق من مفتاح تقنيات" : `متصل: تم التحقق من مفتاح تقنيات. الرصيد ${account.balance} ${account.currency}`,
    missingFields: [],
    verifiedName: settings.phoneNumber || "Taqnyat SMS"
  };
}

async function verifyTelegramConnection(
  request: NextRequest,
  settings: Partial<Record<IntegrationField, string>>
): Promise<ConnectionCheck> {
  const missingFields = getMissingConnectionFields(settings, "telegram");

  if (missingFields.length) {
    return {
      status: "pending",
      message: `غير مكتمل: أكمل ${missingFields.join("، ")}`,
      missingFields
    };
  }

  const token = settings.accessToken?.trim();
  const webhookUrl = getAbsoluteWebhookUrl(request, settings.webhookUrl);
  const secretToken = settings.verifyToken?.trim();

  try {
    const meResponse = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const me = await meResponse.json().catch(() => null) as {
      ok?: boolean;
      result?: { username?: string; first_name?: string; id?: number };
      description?: string;
    } | null;

    if (!meResponse.ok || !me?.ok) {
      return {
        status: "pending",
        message: me?.description || "غير مكتمل: تعذر التحقق من Bot Token",
        missingFields: []
      };
    }

    const setWebhookResponse = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        allowed_updates: ["message"],
        ...(secretToken ? { secret_token: secretToken } : {})
      })
    });
    const webhookResult = await setWebhookResponse.json().catch(() => null) as { ok?: boolean; description?: string } | null;

    if (!setWebhookResponse.ok || !webhookResult?.ok) {
      return {
        status: "pending",
        message: webhookResult?.description || "غير مكتمل: تعذر تفعيل Webhook في Telegram",
        missingFields: []
      };
    }

    return {
      status: "connected",
      message: "متصل: تم التحقق من بوت Telegram وتفعيل الويبهوك",
      missingFields: [],
      verifiedName: me.result?.username || me.result?.first_name,
      displayPhoneNumber: me.result?.id ? String(me.result.id) : undefined
    };
  } catch {
    return {
      status: "pending",
      message: "غير مكتمل: تعذر الوصول إلى Telegram للتحقق من الربط",
      missingFields: []
    };
  }
}

async function verifyMetaConnection(settings: Partial<Record<IntegrationField, string>>, channel: IntegrationChannel): Promise<ConnectionCheck> {
  const missingFields = getMissingConnectionFields(settings, channel);

  if (missingFields.length) {
    return {
      status: "pending",
      message: `غير مكتمل: أكمل ${missingFields.join("، ")}`,
      missingFields
    };
  }

  const metaObjectId = channel === "instagram" || channel === "facebook" || channel === "meta_leads" ? settings.wabaId : settings.phoneNumberId;
  const graphHost = channel === "instagram" ? "https://graph.instagram.com" : "https://graph.facebook.com";
  const url = new URL(`${graphHost}/v22.0/${metaObjectId}`);
  url.searchParams.set("fields", channel === "instagram" ? "id,username,name" : channel === "facebook" || channel === "meta_leads" ? "id,name" : "id,display_phone_number,verified_name");

  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${settings.accessToken}`
      }
    });
    const result = await response.json().catch(() => null) as {
      display_phone_number?: string;
      verified_name?: string;
      username?: string;
      name?: string;
      error?: { message?: string };
    } | null;

    if (!response.ok) {
      return {
        status: "pending",
        message: result?.error?.message || "غير مكتمل: تعذر التحقق من بيانات Meta",
        missingFields: []
      };
    }

    return {
      status: "connected",
      message: channel === "instagram"
        ? "متصل: تم التحقق من حساب Instagram بنجاح"
        : channel === "facebook" || channel === "meta_leads"
          ? "متصل: تم التحقق من صفحة Facebook بنجاح"
          : "متصل: تم التحقق من بيانات Meta بنجاح",
      missingFields: [],
      verifiedName: channel === "instagram" || channel === "facebook" || channel === "meta_leads" ? result?.username || result?.name : result?.verified_name,
      displayPhoneNumber: result?.display_phone_number
    };
  } catch {
    return {
      status: "pending",
      message: "غير مكتمل: تعذر الوصول إلى Meta للتحقق من الربط",
      missingFields: []
    };
  }
}

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();

  if (!user) {
    return NextResponse.json({ message: "غير مصرح" }, { status: 401 });
  }

  const channel = getIntegrationChannel(request);
  if (!(await userHasViewPermission(user, "settings"))) {
    return NextResponse.json({ message: "لا تملك صلاحية الوصول لهذه الميزة" }, { status: 403 });
  }

  // ?channels=whatsapp,instagram,... : every channel's settings in one request (the channels overview),
  // instead of one request per channel with its own sign-in and permission check.
  const many = request.nextUrl.searchParams.get("channels");
  if (many) {
    // Only real channel names; anything else would silently fall back to WhatsApp in toIntegrationChannel.
    const requested = [...new Set(many.split(",").map((value) => value.trim()).filter((value) => value && toIntegrationChannel(value) === value))].slice(0, 20);
    if (request.nextUrl.searchParams.get("summary") === "1") {
      // Card statuses need no secret decryption, default-row creation or provider calls.
      const providerFor = (name: string) => name === "whatsapp" ? "whatsapp_cloud" : name === "sms" ? "taqnyat" : name;
      const rows = await prisma.integrationSetting.findMany({
        where: { tenantId: user.tenantId, provider: { in: requested.map(providerFor) } },
        select: { provider: true, status: true, businessName: true, wabaName: true, phoneNumber: true }
      });
      return NextResponse.json({ channels: Object.fromEntries(requested.map((name) => [name,
        rows.find((row) => row.provider === providerFor(name)) ?? { provider: providerFor(name), status: name === "website" ? "connected" : "pending", businessName: "", wabaName: "", phoneNumber: "" }
      ])) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const entries = await Promise.all(requested.map(async (name) => {
      const key = toIntegrationChannel(name);
      return [name, serializeSettings(await getIntegrationSettings(key, user.tenantId), key)] as const;
    }));
    return NextResponse.json({ channels: Object.fromEntries(entries) });
  }

  const settings = await getIntegrationSettings(channel, user.tenantId);
  return NextResponse.json(serializeSettings(settings, channel));
}

export async function PATCH(request: NextRequest) {
  const user = await getCurrentUser();

  if (!user) {
    return NextResponse.json({ message: "غير مصرح" }, { status: 401 });
  }

  if (!(await userHasViewPermission(user, "settings"))) {
    return NextResponse.json({ message: "لا تملك صلاحية الوصول لهذه الميزة" }, { status: 403 });
  }

  const channel = getIntegrationChannel(request);
  const existingSettings = await getIntegrationSettings(channel, user.tenantId);
  const body = await request.json();
  const allowBlankOverwrite = body.reset === true || body.allowBlankOverwrite === true;

  // Disconnecting (reset) must always be allowed regardless of plan, and
  // "website" (the built-in chat widget) is never plan-gated. Every other
  // channel configured through this generic manual-save endpoint (telegram,
  // sms, and the manual-paste alternative to OAuth for the rest) is subject
  // to the same per-plan restriction as the dedicated OAuth connect routes.
  if (body.reset !== true && isValidChannelKey(channel) && !(await isChannelAllowedForTenant(user.tenantId, channel))) {
    return NextResponse.json({ message: upgradeNeededMessage(channel) }, { status: 403 });
  }
  // A first package connects WhatsApp through the Business app only: a different number typed or sent here is judged too.
  const newNumber = channel === "whatsapp" && body.reset !== true && typeof body.phoneNumberId === "string" ? body.phoneNumberId.trim() : "";
  if (newNumber && newNumber !== existingSettings.phoneNumberId) {
    const blocked = await whatsappApiNumberBlockedMessage(user.tenantId);
    const token = typeof body.accessToken === "string" && body.accessToken !== SECRET_MASK && body.accessToken.trim() ? body.accessToken.trim() : existingSettings.accessToken;
    if (blocked && !(await isBusinessAppNumber(newNumber, token))) return NextResponse.json({ message: blocked }, { status: 403 });
  }
  const data: Partial<Record<IntegrationField, string>> = {};

  for (const field of allowedFields) {
    if (typeof body[field] !== "string") continue;

    const value = body[field].trim();
    const previousValue = existingSettings[field];

    const shouldProtect = secretFieldSet.has(field) && !(channel === "website" && field === "verifyToken");
    if (shouldProtect && value === SECRET_MASK) continue;

    if (!allowBlankOverwrite && value === "" && previousValue.trim() !== "") {
      continue;
    }

    data[field] = shouldProtect && value ? encryptSecret(value) : value;
  }

  const verificationData = Object.fromEntries(
    Object.entries(data).map(([field, value]) => [field, secretFieldSet.has(field) ? (value ? body[field].trim() : value) : value])
  ) as Partial<Record<IntegrationField, string>>;

  if (body.reset !== true && (channel === "telegram" || channel === "x") && user.tenantId && user.tenantId !== "tenant-demo") {
    data.webhookUrl = `/api/${channel}/webhook?tenant=${user.tenantId}`;
  }

  const connectionCheck: ConnectionCheck = body.reset === true
    ? { status: "pending", message: "غير مكتمل: لم يتم حفظ بيانات الربط بعد", missingFields: [] as string[] }
    // The Snapchat connection is made by its own OAuth flow; this route only stores the lead welcome settings
    // for it, so it must never re-verify (and possibly downgrade) the connection against Meta.
    : channel === "snapchat"
      ? { status: existingSettings.status, message: "تم حفظ الإعدادات", missingFields: [] as string[] }
    : channel === "telegram"
      ? await verifyTelegramConnection(request, { ...existingSettings, ...verificationData })
      : channel === "x"
        ? await verifyXConnection({ ...existingSettings, ...verificationData })
      : channel === "google_maps"
          ? await verifyGoogleMapsConnection({ ...existingSettings, ...verificationData })
      : channel === "email"
          ? await verifyEmailConnection({ ...existingSettings, ...verificationData })
      : channel === "tiktok"
          ? await verifyTikTokConnection({ ...existingSettings, ...verificationData })
      : channel === "sms"
          ? await verifySmsConnection({ ...existingSettings, ...verificationData })
      : await verifyMetaConnection({ ...existingSettings, ...verificationData }, channel);
  // One channel belongs to one project of a multi-project account.
  if (body.reset !== true) {
    const usedBy = await channelUsedByOtherProject(user.tenantId, {
      phoneNumberId: data.phoneNumberId ?? existingSettings.phoneNumberId,
      wabaId: data.wabaId ?? existingSettings.wabaId,
      googleLocationId: data.googleLocationId
    });
    if (usedBy) return NextResponse.json({ error: `هذه القناة مرتبطة بمساحة عمل "${usedBy}" في حسابك. افصلها منه أولًا.` }, { status: 409 });
  }
  const integrationId = getIntegrationId(channel, user.tenantId);
  // leadAdsEnabled is an Int column, not a string like every field in
  // `allowedFields` - kept out of that generic loop/typing and merged in
  // separately here instead of widening IntegrationField to non-string values.
  const leadAdsEnabledUpdate = (channel === "meta_leads" || channel === "snapchat" || channel === "tiktok") && (typeof body.leadAdsEnabled === "boolean" || typeof body.leadAdsEnabled === "number")
    ? { leadAdsEnabled: body.leadAdsEnabled ? 1 : 0 }
    : {};
  await prisma.integrationSetting.updateMany({
    where: { id: integrationId, tenantId: user.tenantId },
    data: {
      ...data,
      ...leadAdsEnabledUpdate,
      ...(channel === "linkedin" && body.reset === true ? { linkedinOrgId: "", linkedinOrgName: "", linkedinRefreshToken: "", linkedinTokenExpiresAt: "", linkedinCommentsSyncedAt: "" } : {}),
      provider: channel === "instagram" ? "instagram" : channel === "facebook" ? "facebook" : channel === "telegram" ? "telegram" : channel === "x" ? "x" : channel === "google_maps" ? "google_maps" : channel === "email" ? "email" : channel === "tiktok" ? "tiktok" : channel === "sms" ? "taqnyat" : data.provider,
      status: connectionCheck.status,
      updatedAt: new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Riyadh",
        numberingSystem: "latn",
        calendar: "gregory"
      }).format(new Date())
    }
  });
  // Disconnecting the Page also deletes what was read from it.
  if (channel === "linkedin" && body.reset === true) await deleteLinkedinData(user.tenantId);
  const settings = await prisma.integrationSetting.findFirst({ where: { id: integrationId, tenantId: user.tenantId } });
  if (!settings) return NextResponse.json({ error: "تعذر تحديث إعدادات الربط" }, { status: 404 });

  const channelLabel = channelNames[channel as ChannelNameKey]?.ar || channel;
  await logAdminAction(
    user.tenantId,
    await getTenantCompanyName(user.tenantId),
    body.reset === true
      ? `تم فصل قناة "${channelLabel}" بواسطة ${user.name}.`
      : `تم حفظ بيانات ربط قناة "${channelLabel}" بواسطة ${user.name}.`,
    "معلومة",
    "التكاملات"
  );

  if (
    !body.reset &&
    (settings.status !== connectionCheck.status ||
      (connectionCheck.status === "connected" &&
      ((connectionCheck.verifiedName && connectionCheck.verifiedName !== settings.wabaName) ||
        (connectionCheck.displayPhoneNumber && connectionCheck.displayPhoneNumber !== settings.phoneNumber))))
  ) {
    await prisma.integrationSetting.updateMany({
      where: { id: integrationId, tenantId: user.tenantId },
      data: {
        status: connectionCheck.status,
        wabaName: connectionCheck.verifiedName || settings.wabaName,
        phoneNumber: connectionCheck.displayPhoneNumber || settings.phoneNumber
      }
    });
    const refreshedSettings = await prisma.integrationSetting.findFirst({ where: { id: integrationId, tenantId: user.tenantId } });
    if (!refreshedSettings) return NextResponse.json({ error: "تعذر تحديث إعدادات الربط" }, { status: 404 });

    return NextResponse.json(serializeSettings({
      ...refreshedSettings,
      provider: refreshedSettings.provider,
      status: refreshedSettings.status,
      connectionMessage: connectionCheck.message,
      missingFields: connectionCheck.missingFields
    }, channel));
  }

  return NextResponse.json(serializeSettings({
    ...settings,
    provider: settings.provider,
    status: settings.status,
    connectionMessage: connectionCheck.message,
    missingFields: connectionCheck.missingFields
  }, channel));
}
