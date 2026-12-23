"use client";

import { confirmDialog, notify } from "../../../lib/ui-dialogs";

import CustomSelect from "../../components/CustomSelect";
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { IntegrationSettings } from "../types";
import { KpiRow, PageHero } from "../components/PageHero";
import { useLanguage } from "../i18n";
import { DASHBOARD_HIDDEN_CHANNELS, isHiddenChannel } from "../../../lib/product-availability";
import { usePlanAccess } from "../plan-access-context";
import WhatsAppDisplayName from "../components/WhatsAppDisplayName";
import BusinessVerificationCard from "../components/BusinessVerificationCard";
import WhatsAppPaymentCard from "../components/WhatsAppPaymentCard";
import WhatsAppGrowthGuide from "../components/WhatsAppGrowthGuide";
import { isValidChannelKey, type ChannelKey } from "../../../lib/channel-catalog";
import { channelNames } from "../../channel-names";
import InstagramCommentSync from "../components/InstagramCommentSync";
import LinkedinPagePicker from "../components/LinkedinPagePicker";
import { WhatsAppConnectChoice, WhatsAppBusinessAppStatus } from "../components/WhatsAppBusinessApp";

type MetaSignupData = {
  business_id?: string;
  waba_id?: string;
  whatsapp_business_account_id?: string;
  phone_number_id?: string;
  phone_number?: string;
};

type FacebookSdk = {
  init: (options: { appId: string; xfbml: boolean; version: string }) => void;
  login: (
    callback: (response: { authResponse?: { code?: string } }) => void,
    options: Record<string, unknown>
  ) => void;
};

type FacebookWindow = typeof window & { FB?: FacebookSdk; fbAsyncInit?: () => void };

const businessVerticalOptions: Array<{ value: string; ar: string; en: string }> = [
  { value: "OTHER", ar: "أخرى", en: "Other" },
  { value: "AUTO", ar: "سيارات", en: "Automotive" },
  { value: "BEAUTY", ar: "تجميل وعناية", en: "Beauty, Spa and Salon" },
  { value: "APPAREL", ar: "ملابس وأزياء", en: "Clothing and Apparel" },
  { value: "EDU", ar: "تعليم", en: "Education" },
  { value: "ENTERTAIN", ar: "ترفيه", en: "Entertainment" },
  { value: "EVENT_PLAN", ar: "تنظيم فعاليات", en: "Event Planning" },
  { value: "FINANCE", ar: "مالية ومصرفية", en: "Finance and Banking" },
  { value: "GROCERY", ar: "بقالة وأغذية", en: "Food and Grocery" },
  { value: "GOVT", ar: "قطاع حكومي", en: "Public Service" },
  { value: "HOTEL", ar: "فنادق وضيافة", en: "Hotel and Lodging" },
  { value: "HEALTH", ar: "صحة وطب", en: "Medical and Health" },
  { value: "NONPROFIT", ar: "غير ربحي", en: "Non-profit" },
  { value: "PROF_SERVICES", ar: "خدمات مهنية", en: "Professional Services" },
  { value: "RETAIL", ar: "تجزئة وتسوق", en: "Shopping and Retail" },
  { value: "TRAVEL", ar: "سفر ونقل", en: "Travel and Transportation" },
  { value: "RESTAURANT", ar: "مطاعم", en: "Restaurant" },
  { value: "NOT_A_BIZ", ar: "ليس نشاطًا تجاريًا", en: "Not A Business" }
];

const emptySettings: IntegrationSettings = {
  id: "meta-whatsapp",
  tenantId: "tenant-demo",
  provider: "whatsapp_cloud",
  status: "pending",
  businessName: "",
  wabaName: "",
  phoneNumber: "",
  phoneNumberId: "",
  wabaId: "",
  appId: "",
  configId: "",
  verifyToken: "",
  accessToken: "",
  xConsumerKey: "",
  xConsumerSecret: "",
  xBearerToken: "",
  xAccessToken: "",
  xAccessTokenSecret: "",
  googleAccountId: "",
  googleLocationId: "",
  googleRefreshToken: "",
  youtubeChannelId: "",
  youtubeChannelTitle: "",
  youtubeRefreshToken: "",
  youtubeTokenExpiresAt: "",
  youtubeCommentsSyncedAt: "",
  linkedinOrgId: "",
  linkedinOrgName: "",
  linkedinRefreshToken: "",
  linkedinTokenExpiresAt: "",
  linkedinCommentsSyncedAt: "",
  leadAdsEnabled: 0,
  leadWelcomeTemplateName: "",
  snapchatAdAccountId: "",
  snapchatOrganizationId: "",
  snapchatOrgName: "",
  snapchatRefreshToken: "",
  snapchatTokenExpiresAt: "",
  snapchatLeadsSyncedAt: "",
  whatsappPaymentIssueAt: "",
  webhookUrl: "/api/meta/webhook",
  updatedAt: "-"
};

type TFn = (ar: string, en: string) => string;

function statusLabel(status: IntegrationSettings["status"], t: TFn) {
  const labels: Record<IntegrationSettings["status"], string> = {
    connected: t("متصل", "Connected"),
    pending: t("غير مكتمل", "Incomplete"),
    not_connected: t("غير متصل", "Not connected")
  };
  return labels[status];
}

function getWizardSteps(t: TFn) {
  return [
    {
      title: t("اختر قناة", "Choose a channel"),
      description: t("اختر الخدمة التي تود ربطها مع حسابك في Linkly.", "Choose the service you want to connect to your Linkly account.")
    },
    {
      title: t("إنشاء قناة تواصل", "Create a communication channel"),
      description: t("قم بالمصادقة على حسابك وإنشاء قناة التواصل.", "Authenticate your account and create the communication channel.")
    },
    {
      title: t("ربط Meta", "Connect Meta"),
      description: t("افتح نافذة Meta واختر حافظة الأعمال وحساب واتساب والرقم.", "Open the Meta window and choose your business portfolio, WhatsApp account, and number.")
    },
    {
      title: t("اكتمل الربط", "Connection complete"),
      description: t("أصبح كل شيء جاهزًا الآن.", "Everything is ready now.")
    }
  ];
}

export type ChannelId = "whatsapp" | "facebook" | "website" | "instagram" | "telegram" | "x" | "email" | "gmail" | "zapier" | "google_maps" | "tiktok" | "sms" | "youtube" | "linkedin" | "snapchat";
// The channel picker/wizard never selects the raw "email" record directly —
// Gmail is the only UI-facing channel for it (see apiChannel()) — so the
// selectable subset excludes it.
type SelectableChannelId = Exclude<ChannelId, "email">;

function getChannels(t: TFn): Array<{ id: SelectableChannelId; title: string; description: string; active: boolean }> {
  return [
    { id: "whatsapp", title: t(channelNames.whatsapp.ar, channelNames.whatsapp.en), description: t("ادعم عملاءك عبر واتساب", "Support your customers on WhatsApp"), active: true },
    { id: "facebook", title: t(channelNames.facebook.ar, channelNames.facebook.en), description: t("اربط صفحتك على فيسبوك", "Connect your Facebook page"), active: true },
    { id: "website", title: t(channelNames.website.ar, channelNames.website.en), description: t("أنشئ أداة محادثة مباشرة", "Create a live-chat widget"), active: true },
    { id: "instagram", title: t(channelNames.instagram.ar, channelNames.instagram.en), description: t("اربط حساب إنستغرام الخاص بك", "Connect your Instagram account"), active: true },
    { id: "telegram", title: t(channelNames.telegram.ar, channelNames.telegram.en), description: t("اضبط قناة تيليجرام باستخدام رمز البوت", "Configure Telegram channel using Bot token"), active: true },
    { id: "x", title: t(channelNames.x.ar, channelNames.x.en), description: t("اربط حساب إكس عبر التفويض الآمن", "Connect your X account via OAuth"), active: true },
    { id: "gmail", title: t(channelNames.gmail.ar, channelNames.gmail.en), description: t("اربط جيميل مباشرة عبر التفويض الآمن", "Connect Gmail directly via OAuth"), active: true },
    { id: "google_maps", title: t(channelNames.google_maps.ar, channelNames.google_maps.en), description: t("اربط ملف نشاطك التجاري على جوجل", "Connect your Google Business Profile"), active: true },
    { id: "tiktok", title: t(channelNames.tiktok.ar, channelNames.tiktok.en), description: t("اربط حساب تيك توك لإدارة المحادثات والتعليقات", "Connect your TikTok account to manage messages and comments"), active: true },
    { id: "sms", title: t(channelNames.sms.ar, channelNames.sms.en), description: t("أرسل الرسائل النصية لعملائك عبر تقنيات", "Send SMS messages to your customers via Taqnyat"), active: true },
    { id: "youtube", title: t(channelNames.youtube.ar, channelNames.youtube.en), description: t("استقبل وردّ على تعليقات فيديوهاتك", "Receive and reply to your videos' comments"), active: true },
    { id: "linkedin", title: t(channelNames.linkedin.ar, channelNames.linkedin.en), description: t("استقبل وردّ على تعليقات منشورات صفحتك", "Receive and reply to your page's post comments"), active: true },
  ];
}

// Gmail is shown as its own channel card, but still reads/writes the single
// shared "email" integration record on the backend.
function apiChannel(channel: ChannelId) {
  return channel === "gmail" || channel === "zapier" ? "email" : channel;
}

// Channels the auto-reply bot engine currently supports (lib/bot-engine.ts).
const botSupportedChannels: ChannelId[] = ["whatsapp", "telegram", "instagram", "facebook", "x", "website"];

const publicAppUrl = process.env.NEXT_PUBLIC_APP_URL || "https://linklysa.io";
// WhatsApp Embedded Signup always uses Linkly's own tech-provider Meta app,
// never the per-tenant Instagram/Facebook app id from NEXT_PUBLIC_META_APP_ID.
const techProviderMetaAppId = "1296230909161568";
const techProviderMetaConfigId = "1428169365888624";

let facebookSdkPromise: Promise<void> | null = null;

function loadFacebookSdk(appId: string): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  const w = window as FacebookWindow;
  if (w.FB) return Promise.resolve();
  if (facebookSdkPromise) return facebookSdkPromise;

  facebookSdkPromise = new Promise((resolve) => {
    w.fbAsyncInit = () => {
      const sdk = w.FB;
      if (!sdk) return;
      sdk.init({ appId, xfbml: false, version: "v26.0" });
      resolve();
    };

    if (!document.getElementById("facebook-jssdk")) {
      const script = document.createElement("script");
      script.id = "facebook-jssdk";
      script.src = "https://connect.facebook.net/en_US/sdk.js";
      script.async = true;
      document.body.appendChild(script);
    }
  });

  return facebookSdkPromise;
}

type IntegrationResponse = IntegrationSettings & {
  connectionMessage?: string;
  missingFields?: string[];
};

type SettingsViewProps = {
  onIntegrationChange?: (settings: IntegrationSettings) => void;
};

export function ChannelIcon({ id }: { id: ChannelId }) {
  if (id === "whatsapp") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.08-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.08-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Zm-5.42 7.4h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26C2.16 6.44 6.6 2 12.05 2c2.64 0 5.12 1.03 6.99 2.9a9.83 9.83 0 0 1 2.89 6.99c0 5.45-4.44 9.89-9.88 9.89ZM20.46 3.49A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89a11.82 11.82 0 0 0-3.48-8.42Z" />
      </svg>
    );
  }

  if (id === "facebook") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14.4 8.05h2.35V4.18A27.4 27.4 0 0 0 13.33 4c-3.39 0-5.7 2.07-5.7 5.87v3.3H3.8v4.33h3.83V24h4.62v-6.5h3.62l.57-4.33h-4.19V10.3c0-1.25.34-2.25 2.15-2.25Z" />
      </svg>
    );
  }

  if (id === "instagram") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="4" width="16" height="16" rx="4.8" />
        <circle cx="12" cy="12" r="3.6" />
        <circle cx="16.9" cy="7.1" r="1.1" />
      </svg>
    );
  }

  if (id === "telegram") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m21.7 4.5-3.06 14.42c-.23 1.02-.84 1.28-1.7.8l-4.7-3.46-2.26 2.18c-.25.25-.46.46-.95.46l.34-4.78L18.08 6.4c.38-.34-.08-.53-.58-.2L6.78 12.95l-4.62-1.44c-1-.31-1.02-1 .21-1.48L20.44 3.1c.84-.31 1.57.2 1.26 1.4Z" />
      </svg>
    );
  }

  if (id === "x") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M18.7 2h3.1l-6.9 7.9L23 22h-6.4l-5-7.4L5.8 22H2.7l7.4-8.5L2.3 2h6.6l4.5 6.7L18.7 2Zm-1.1 17.9h1.7L8 4H6.2l11.4 15.9Z" />
      </svg>
    );
  }

  if (id === "gmail" || id === "email") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="2.2" />
        <path d="m4.2 6.8 7.8 6.1 7.8-6.1" />
      </svg>
    );
  }

  if (id === "website") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.6 2.6 3.9 5.6 3.9 9s-1.3 6.4-3.9 9c-2.6-2.6-3.9-5.6-3.9-9S9.4 5.6 12 3Z" />
      </svg>
    );
  }

  if (id === "google_maps") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 21s6.4-5.62 6.4-11.13A6.4 6.4 0 0 0 5.6 9.87C5.6 15.38 12 21 12 21Z" />
        <circle cx="12" cy="9.9" r="2.2" />
      </svg>
    );
  }

  if (id === "tiktok") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M16.6 5.82c-.86-.86-1.35-2.03-1.35-3.24h-3.15v13.6c0 1.46-1.19 2.65-2.65 2.65a2.65 2.65 0 0 1 0-5.3c.27 0 .53.04.78.11V10.5a5.8 5.8 0 0 0-.78-.05 5.8 5.8 0 1 0 5.8 5.8V9.4a7.34 7.34 0 0 0 4.3 1.38V7.62a4.32 4.32 0 0 1-2.95-1.8Z" />
      </svg>
    );
  }

  if (id === "sms") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-4.4 3.3A.6.6 0 0 1 3.6 20V6a1 1 0 0 1 1-1Z" />
        <path d="M7.5 9.5h9M7.5 12.8h6" />
      </svg>
    );
  }

  if (id === "youtube") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2" y="5" width="20" height="14" rx="4" />
        <path d="M10 9.3v5.4l4.8-2.7L10 9.3Z" fill="#fff" stroke="none" />
      </svg>
    );
  }

  if (id === "linkedin") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20.45 20.45h-3.55v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.36V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.38-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12ZM7.12 20.45H3.56V9h3.56v11.45Z" />
      </svg>
    );
  }

  if (id === "snapchat") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2.7c2.55 0 4.2 1.99 4.2 4.6 0 .58-.03 1.4-.09 2.05.03.02.34.2.83.2.5 0 .82-.14.98-.14.32 0 .55.22.55.5 0 .32-.29.48-.72.63-.35.13-.79.24-.79.45 0 .1.06.24.14.4.5 1.06 1.56 2.16 3.29 2.55.19.04.31.16.31.32 0 .1-.03.2-.14.3-.34.32-1.15.6-2.19.79-.06.06-.09.5-.16.72-.06.2-.19.32-.44.32h-.03c-.24 0-.6-.05-1.06-.05-.66 0-1.19.13-1.85.6-.72.5-1.5 1.07-2.83 1.07s-2.09-.56-2.82-1.06c-.66-.47-1.2-.6-1.86-.6-.47 0-.83.05-1.05.05h-.04c-.25 0-.38-.12-.44-.32-.07-.22-.1-.66-.16-.72-1.04-.19-1.85-.47-2.19-.79-.11-.1-.14-.2-.14-.3 0-.16.12-.28.31-.32 1.73-.39 2.79-1.49 3.29-2.55.08-.16.14-.3.14-.4 0-.21-.44-.32-.79-.45-.43-.15-.72-.31-.72-.63 0-.28.23-.5.55-.5.16 0 .48.14.98.14.49 0 .8-.18.83-.2-.06-.65-.09-1.47-.09-2.05 0-2.61 1.65-4.6 4.2-4.6Z" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 6h14v9H8.8L5 18.5V6Z" />
      <path d="M8 9h8M8 12h5" />
    </svg>
  );
}

export default function SettingsView({ onIntegrationChange }: SettingsViewProps) {
  const { t, language } = useLanguage();
  const { access, isChannelLocked, promptForChannel } = usePlanAccess();
  // "Check the connection": asks Meta why WhatsApp sending may be refused (see lib/whatsapp-diagnose.ts).
  const [growthGuideOpen, setGrowthGuideOpen] = useState(false);
  const [diagnose, setDiagnose] = useState<{ loading: boolean; error: string; result: { ok: boolean; advice: string; checks: Array<{ id: string; label: string; status: "ok" | "fail" | "warn"; detail: string }> } | null } | null>(null);
  async function runWhatsAppDiagnose() {
    setDiagnose({ loading: true, error: "", result: null });
    const response = await fetch("/api/meta/whatsapp-diagnose", { method: "POST" }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (!response || !payload?.ok) {
      setDiagnose({ loading: false, error: payload?.error || t("تعذر الفحص، حاول لاحقًا", "Could not run the check, try again later"), result: null });
      return;
    }
    setDiagnose({ loading: false, error: "", result: payload.data });
  }
  // A channel the tenant's plan doesn't include: shown locked, opens the upgrade popup.
  const planLockedChannel = (id: ChannelId): ChannelKey | null => {
    const key = apiChannel(id);
    return isValidChannelKey(key) && isChannelLocked(key) ? key : null;
  };
  const channels = useMemo(() => getChannels(t), [t]);
  const wizardSteps = useMemo(() => getWizardSteps(t), [t]);
  const [settings, setSettings] = useState<IntegrationSettings>(emptySettings);
  const [selectedChannel, setSelectedChannel] = useState<SelectableChannelId>(() => {
    // Popups fall back to a full-page redirect (e.g. "?meta=tiktok-callback")
    // when window.opener isn't available instead of just closing themselves,
    // so land on the channel that was actually just connected instead of
    // always defaulting to WhatsApp.
    if (typeof window === "undefined") return "whatsapp";
    const params = new URLSearchParams(window.location.search);
    const meta = params.get("meta") || "";
    if (meta === "instagram-callback") return "instagram";
    if (meta === "facebook-callback") return "facebook";
    if (meta === "tiktok-callback") return "tiktok";
    if (meta === "callback") return "whatsapp";
    if (params.has("gmail")) return "gmail";
    if (params.has("youtube")) return "youtube";
    if (params.has("linkedin")) return "linkedin";
    if (params.has("snapchat")) return "snapchat";
    if (params.has("x")) return "x";
    return "whatsapp";
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // WhatsApp Embedded Signup finishes (the FINISH postMessage) before our own
  // /api/meta/callback fetch resolves and confirms the connection - without
  // this flag the summary panel showed "the connection isn't complete yet,
  // finish it first" for that whole gap, reading like the user needs to do
  // something else, when the connection is actually completing itself.
  const [connectingViaMeta, setConnectingViaMeta] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [checkingXRealtime, setCheckingXRealtime] = useState(false);
  const [xChatBusy, setXChatBusy] = useState(false);
  const [xChatEnabled, setXChatEnabled] = useState<boolean | null>(null);
  const [copied, setCopied] = useState("");
  // Back from LinkedIn's consent with several Pages: open on the step that asks which one.
  const [wizardStep, setWizardStep] = useState(() => (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("linkedin") ? 3 : 1));
  const [testRecipient, setTestRecipient] = useState("");
  const [testTemplateName, setTestTemplateName] = useState("");
  const [testTemplates, setTestTemplates] = useState<Array<{ name: string; message: string }>>([]);
  const [testMessage, setTestMessage] = useState("");
  const [testSending, setTestSending] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [businessProfile, setBusinessProfile] = useState({ about: "", address: "", description: "", email: "", vertical: "", website1: "", website2: "" });
  const [businessProfilePictureUrl, setBusinessProfilePictureUrl] = useState("");
  const [businessProfilePictureDataUrl, setBusinessProfilePictureDataUrl] = useState("");
  const [businessProfileLoading, setBusinessProfileLoading] = useState(false);
  const [businessProfileSaving, setBusinessProfileSaving] = useState(false);
  const [businessProfileFeedback, setBusinessProfileFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [registrationNeeded, setRegistrationNeeded] = useState(false);
  const [numberRegistration, setNumberRegistration] = useState<{ status: string; message: string } | null>(null);
  const [retryingRegistration, setRetryingRegistration] = useState(false);
  const [registrationPin, setRegistrationPin] = useState("");
  const [registeringPhone, setRegisteringPhone] = useState(false);
  const [oauthEmailStatus, setOauthEmailStatus] = useState<{ provider: "webhook" | "gmail"; status: "connected" | "not_connected" | "pending"; emailAddress: string } | null>(null);
  const [channelBotEnabled, setChannelBotEnabled] = useState(false);
  const [channelBotLoading, setChannelBotLoading] = useState(false);
  const [showWebhookToken, setShowWebhookToken] = useState(false);
  const [overviewStatuses, setOverviewStatuses] = useState<Partial<Record<ChannelId, IntegrationSettings>>>({});
  // Until the statuses arrive, a card can't say "Connect": a connected channel would briefly look disconnected.
  const [overviewLoaded, setOverviewLoaded] = useState(false);
  const [overviewError, setOverviewError] = useState(false);
  const [overviewRetry, setOverviewRetry] = useState(0);
  const loadedChannelRef = useRef<ChannelId | null>(null);
  const [settingsRetry, setSettingsRetry] = useState(0);
  const [emailStatusLoaded, setEmailStatusLoaded] = useState(false);
  const [wizardModalOpen, setWizardModalOpen] = useState(() => {
    // Popups fall back to a full-page redirect when window.opener isn't
    // available, so land straight on the connected-channel modal instead of
    // silently dropping the result behind the closed overview.
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return params.has("meta") || params.has("gmail") || params.has("youtube") || params.has("linkedin") || params.has("snapchat") || params.has("x");
  });
  useEffect(() => {
    // The X connect/callback routes land back here with ?x=<result>: say what happened instead of dropping it silently.
    if (typeof window === "undefined") return;
    const result = new URLSearchParams(window.location.search).get("x");
    if (!result) return;
    const messages: Record<string, { type: "success" | "error"; text: string }> = {
      connected: { type: "success", text: t("تم ربط حساب X بنجاح.", "X account connected.") },
      "connected-realtime-pending": { type: "success", text: t("تم ربط حساب X. استقبال الرسائل الفورية يحتاج تفعيلًا إضافيًا من X، ويعمل الاستقبال الدوري في هذه الأثناء.", "X account connected. Real-time delivery needs extra activation from X; periodic sync works meanwhile.") },
      "missing-app-keys": { type: "error", text: t("ربط X غير مفعّل بعد على الخادم (مفاتيح تطبيق X ناقصة). تواصل مع الدعم.", "Connecting X is not enabled on the server yet (the X app keys are missing). Please contact support.") },
      forbidden: { type: "error", text: t("لا تملك صلاحية ربط X.", "You do not have permission to connect X.") },
      "plan-upgrade-needed": { type: "error", text: t("قناة X غير متاحة في باقتك الحالية. رقِّ باقتك لاستخدامها.", "The X channel is not included in your plan. Upgrade to use it.") },
      "invalid-callback": { type: "error", text: t("انتهت جلسة الربط أو الرابط غير صالح. حاول الربط من جديد.", "The connection session expired or the link is invalid. Try connecting again.") },
      "token-failed": { type: "error", text: t("رفض X طلب الربط. تأكد من رابط الرجوع (Callback URL) في تطبيق X ثم حاول من جديد.", "X rejected the connection. Check the Callback URL in the X app, then try again.") },
      "account-failed": { type: "error", text: t("تعذر قراءة بيانات حساب X بعد الموافقة. حاول من جديد.", "Could not read the X account after approval. Try again.") }
    };
    const message = messages[result];
    if (message) setSaveFeedback(message);
  }, [t]);
  useEffect(() => {
    // Strip the one-time OAuth callback params (meta=..., channel=email,
    // gmail=connected) once they've been read above - otherwise reloading
    // or simply revisiting this URL keeps reopening the same modal forever.
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("meta") && !url.searchParams.has("gmail") && !url.searchParams.has("youtube") && !url.searchParams.has("linkedin") && !url.searchParams.has("snapchat") && !url.searchParams.has("x")) return;
    url.searchParams.delete("x");
    url.searchParams.delete("meta");
    url.searchParams.delete("gmail");
    url.searchParams.delete("youtube");
    url.searchParams.delete("linkedin");
    url.searchParams.delete("snapchat");
    url.searchParams.delete("channel");
    window.history.replaceState(null, "", url.toString());
  }, []);
  const metaSignupDataRef = useRef<MetaSignupData>({});
  // Set when Meta reports that a number kept in the WhatsApp Business app was connected (it then only names the account).
  const businessAppWabaRef = useRef("");
  const signupFinishedRef = useRef(false);
  const hasSelectedChannelRef = useRef(false);
  const isInstagram = selectedChannel === "instagram";
  const isFacebook = selectedChannel === "facebook";
  const isTelegram = selectedChannel === "telegram";
  const isX = selectedChannel === "x";
  const isGoogleMaps = selectedChannel === "google_maps";
  const isYoutube = selectedChannel === "youtube";
  const isLinkedin = selectedChannel === "linkedin";
  const isSnapchat = selectedChannel === "snapchat";
  const isGmail = selectedChannel === "gmail";
  const isZapier = selectedChannel === "zapier";
  const isEmail = isGmail || isZapier;
  const isWebsite = selectedChannel === "website";
  const isTikTok = selectedChannel === "tiktok";
  const isSms = selectedChannel === "sms";
  const isWhatsApp = selectedChannel === "whatsapp";
  const isConnected = isGmail
    // Match the overview grid's isChannelConnected() check exactly (no
    // provider comparison) - requiring provider === "gmail" here caused the
    // wizard to show "not connected" for accounts that were genuinely
    // connected and shown as such everywhere else on the page.
    ? oauthEmailStatus?.status === "connected"
    : settings.status === "connected";
  // WhatsApp/Instagram/Facebook are pure OAuth - there's nothing to enter
  // manually before connecting, so the data/webhook section only appears
  // once the OAuth round trip actually finishes (isConnected). Clicking
  // Connect should go straight to the Meta window, not to a form.
  const showIntegrationData = (
    isTelegram || isGoogleMaps || isEmail || isWebsite || isYoutube || isLinkedin || isSnapchat
      ? wizardStep >= 4
      : isFacebook || isInstagram || isWhatsApp || isX
        ? false
        : wizardStep >= 3
  ) || isConnected;
  // Gmail hides the manual Webhook setup UI once OAuth is actually connected.
  const hideManualEmailSetup = isGmail && isConnected;

  useEffect(() => {
    setShowWebhookToken(false);
  }, [selectedChannel]);

  useEffect(() => {
    if (isWhatsApp && wizardModalOpen) {
      void loadFacebookSdk(techProviderMetaAppId);
    }
  }, [isWhatsApp, settings.appId, wizardModalOpen]);

  useEffect(() => {
    if (isWhatsApp && settings.status === "connected" && wizardModalOpen) {
      void loadBusinessProfile();
      void loadNumberRegistration();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWhatsApp, settings.status, wizardModalOpen]);

  useEffect(() => {
    if (!isWhatsApp || settings.status !== "connected" || !wizardModalOpen) return;
    let cancelled = false;
    // Sync first so an account connected before this feature existed (or
    // whose local Template rows are stale) still picks up whatever's
    // already approved on the WABA - including Meta's built-in
    // "hello_world" sample - without the user having to visit the
    // Templates page and press sync manually.
    fetch("/api/templates/sync-meta", { method: "POST" })
      .catch(() => null)
      .then(() => fetch("/api/templates"))
      .then((response) => response.json())
      .then((result: { ok: boolean; data?: Array<{ name: string; message: string; status?: string }> }) => {
        if (cancelled || !result?.ok) return;
        const approved = (result.data || []).filter((template) => template.status === "معتمد");
        setTestTemplates(approved.map((template) => ({ name: template.name, message: template.message })));
        setTestTemplateName((current) => current || approved[0]?.name || "");
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [isWhatsApp, settings.status, wizardModalOpen]);

  useEffect(() => {
    // Fetch once on mount (not gated on isGmail) so the overview list shows
    // Gmail's real OAuth status right away instead of only after the user
    // has clicked into the Gmail card at least once this session.
    fetch("/api/email/integration")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => setOauthEmailStatus(data))
      .catch(() => {})
      .finally(() => setEmailStatusLoaded(true));
  }, []);

  // Overview list at the top of the page ("القنوات المربوطة") needs the
  // connection status of every channel at once, not just the one currently
  // selected in the wizard below — fetch them all in parallel on mount.
  // One request for every channel (the endpoint's ?channels= mode) instead of one per channel.
  useEffect(() => {
    let cancelled = false;
    const names = [...new Set(channels.map((channel) => apiChannel(channel.id)))];
    setOverviewError(false);
    fetch(`/api/settings/integration?channels=${names.join(",")}&summary=1`, { cache: "no-store" })
      .then((response) => { if (!response.ok) throw new Error("Channel overview unavailable"); return response.json(); })
      .then((data: { channels?: Record<string, IntegrationSettings> } | null) => {
        if (cancelled) return;
        if (!data?.channels || names.some((name) => !data.channels?.[name])) throw new Error("Incomplete channel overview");
        const map: Partial<Record<ChannelId, IntegrationSettings>> = {};
        channels.forEach((channel) => {
          const settings = data?.channels?.[apiChannel(channel.id)];
          if (settings) map[channel.id] = settings;
        });
        setOverviewStatuses((current) => ({ ...map, ...current }));
        setOverviewLoaded(true);
      })
      .catch(() => { if (!cancelled) setOverviewError(true); });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overviewRetry]);

  // Keep the overview row for the channel currently open in the wizard in
  // sync the moment it connects/disconnects, without waiting on a refetch.
  useEffect(() => {
    if (loadedChannelRef.current !== selectedChannel) return;
    setOverviewStatuses((current) => ({ ...current, [selectedChannel]: settings }));
  }, [selectedChannel, settings]);

  const overviewGmailAddress = oauthEmailStatus?.emailAddress;
  const isChannelConnected = (channel: ChannelId) => {
    if (channel === "gmail") {
      return oauthEmailStatus?.status === "connected";
    }
    return overviewStatuses[channel]?.status === "connected";
  };
  const channelHandle = (channelId: ChannelId) => {
    const data = overviewStatuses[channelId];
    // TikTok keeps the follower count in phoneNumber (shown as a stat), so its card names the account instead.
    if (channelId === "tiktok") return data?.wabaName || data?.businessName;
    return channelId === "gmail" ? overviewGmailAddress : data?.phoneNumber || data?.wabaName || data?.businessName;
  };
  // Temporarily locked while these channels are paused for rework - the
  // underlying integrations stay intact, they're just hidden from new
  // connections for now.
  // YouTube and SMS are being finished too (lib/product-availability.ts); a workspace that already connected one keeps its card.
  // An account named for a review (lib/channel-preview.ts) can connect its channel before everyone else.
  const temporarilyLockedChannelIds = new Set<ChannelId>((["google_maps", "linkedin", ...(["youtube", "sms"] as const).filter((id) => !isChannelConnected(id))] as ChannelId[]).filter((id) => !access.previewChannels?.includes(id)));
  // Google Business Profile and YouTube are out of sight for now (lib/product-availability.ts); one already connected keeps its card.
  const shownChannels = channels.filter((channel) => !(DASHBOARD_HIDDEN_CHANNELS.includes(channel.id) && !isChannelConnected(channel.id)));

  function goToChannelSetup(channelId: SelectableChannelId) {
    setSelectedChannel(channelId);
    setWizardStep(
      channelId === "instagram" || channelId === "facebook" || channelId === "telegram" || channelId === "x" || channelId === "tiktok" || channelId === "sms" || channelId === "whatsapp" || channelId === "google_maps" || channelId === "linkedin"
        ? 3
        : 4
    );
    setWizardModalOpen(true);
  }

  // Facebook/Instagram have nothing to configure and only one way to
  // connect, so clicking Connect should jump straight into the Meta OAuth
  // window instead of opening a popup that just contains another button.
  function connectChannel(channelId: SelectableChannelId) {
    if (channelId === "facebook" || channelId === "instagram") {
      setSelectedChannel(channelId);
      void openMetaWindow(channelId);
      return;
    }
    goToChannelSetup(channelId);
  }

  const webhookUrl = useMemo(() => {
    if (typeof window === "undefined") return settings.webhookUrl;
    if (settings.webhookUrl.startsWith("http")) return settings.webhookUrl;
    return `${window.location.origin}${settings.webhookUrl}`;
  }, [settings.webhookUrl]);
  const telegramBotLink = useMemo(() => {
    if (!isTelegram || settings.status !== "connected") return "";
    const username = settings.wabaName.trim().replace(/^@/, "");
    if (!username) return "";
    return `https://t.me/${username}`;
  }, [isTelegram, settings.status, settings.wabaName]);
  const currentWizardSteps = useMemo(() => {
    const channelName = isWebsite ? t(channelNames.website.ar, channelNames.website.en) : isTikTok ? t(channelNames.tiktok.ar, channelNames.tiktok.en) : isSms ? t(channelNames.sms.ar, channelNames.sms.en) : isZapier ? "Zapier" : isGmail ? t(channelNames.gmail.ar, channelNames.gmail.en) : isGoogleMaps ? t(channelNames.google_maps.ar, channelNames.google_maps.en) : isYoutube ? t(channelNames.youtube.ar, channelNames.youtube.en) : isLinkedin ? t(channelNames.linkedin.ar, channelNames.linkedin.en) : isSnapchat ? t(channelNames.snapchat.ar, channelNames.snapchat.en) : isX ? t(channelNames.x.ar, channelNames.x.en) : isTelegram ? t(channelNames.telegram.ar, channelNames.telegram.en) : isFacebook ? t(channelNames.facebook.ar, channelNames.facebook.en) : isInstagram ? t(channelNames.instagram.ar, channelNames.instagram.en) : t(channelNames.whatsapp.ar, channelNames.whatsapp.en);

    return wizardSteps.map((step, index) => {
      if (index === 0) {
        return {
          ...step,
          description: t(`اختر قناة ${channelName} أو أي قناة تريد ربطها مع حسابك.`, `Choose ${channelName} or any other channel you want to connect to your account.`)
        };
      }

      if (index === 1) {
        return isEmail
          ? {
              title: t("تجهيز البريد", "Set up email"),
              description: t("احفظ بريد الإرسال ورابط استقبال الرسائل.", "Save the sender email and the inbound message link.")
            }
          : isGoogleMaps
          ? {
              title: t("تجهيز جوجل", "Set up Google"),
              description: t("الربط يتم مباشرة من حساب جوجل الخاص بالنشاط.", "The connection is made directly from the business's Google account.")
            }
          : isYoutube
          ? {
              title: t("تجهيز يوتيوب", "Set up YouTube"),
              description: t("الربط يتم مباشرة من حساب يوتيوب الخاص بالقناة.", "The connection is made directly from the channel's YouTube account.")
            }
          : isLinkedin
          ? {
              title: t("تجهيز لينكد إن", "Set up LinkedIn"),
              description: t("الربط يتم مباشرة من صفحة الشركة على لينكد إن.", "The connection is made directly from the LinkedIn Company Page.")
            }
          : isSnapchat
          ? {
              title: t("تجهيز سناب شات", "Set up Snapchat"),
              description: t("الربط يتم مباشرة من حساب سناب شات الإعلاني.", "The connection is made directly from the Snapchat ad account.")
            }
          : isX
          ? {
              title: t("إنشاء تطبيق إكس", "Create an X app"),
              description: t("جهّز تطبيق مطوري إكس بصلاحيات الرسائل والردود.", "Set up an X Developer app with messaging and reply permissions.")
            }
          : isFacebook
          ? {
              title: t("ربط صفحة فيسبوك", "Connect a Facebook page"),
              description: t("سجّل الدخول عبر ميتا واختر صفحة فيسبوك.", "Log in via Meta and choose your Facebook page.")
            }
          : isTelegram
          ? {
              title: t("إنشاء بوت تيليجرام", "Create a Telegram bot"),
              description: t("أنشئ بوت من BotFather ثم انسخ Bot Token.", "Create a bot via BotFather, then copy the Bot Token.")
            }
          : isInstagram
            ? {
                title: t("إنشاء قناة إنستغرام", "Create an Instagram channel"),
                description: t("صادق على حساب إنستغرام المرتبط بصفحة فيسبوك.", "Authenticate the Instagram account linked to your Facebook page.")
              }
            : isTikTok
              ? {
                  title: t("تجهيز حساب تيك توك", "Prepare your TikTok account"),
                  description: t("جهّز حساب تيك توك الخاص بنشاطك التجاري.", "Get your business TikTok account ready.")
                }
            : isSms
              ? {
                  title: t("إنشاء حساب تقنيات", "Create a Taqnyat account"),
                  description: t("أنشئ حساب تقنيات واطلب اعتماد اسم المرسل لنشاطك التجاري.", "Sign up for Taqnyat and get your sender name approved.")
                }
            : step;
      }

      if (index === 2) {
        return isEmail
          ? {
              title: t("ربط Webhook", "Connect a webhook"),
              description: t("اربط مزود البريد أو Zapier برابط الاستقبال.", "Connect your email provider or Zapier to the inbound link.")
            }
          : isGoogleMaps
          ? {
              title: t("ربط Google", "Connect Google"),
              description: t("اضغط ربط Google واختر النشاط التجاري.", "Click Connect Google and choose the business.")
            }
          : isYoutube
          ? {
              title: t("ربط يوتيوب", "Connect YouTube"),
              description: t("اضغط ربط يوتيوب واختر القناة.", "Click Connect YouTube and choose the channel.")
            }
          : isLinkedin
          ? {
              title: t("ربط لينكد إن", "Connect LinkedIn"),
              description: t("اضغط ربط لينكد إن واختر صفحة الشركة.", "Click Connect LinkedIn and choose the Company Page.")
            }
          : isSnapchat
          ? {
              title: t("ربط سناب شات", "Connect Snapchat"),
              description: t("اضغط ربط سناب شات واختر الحساب الإعلاني.", "Click Connect Snapchat and choose the ad account.")
            }
          : isX
          ? {
              title: t("ربط X", "Connect X"),
              description: t("أدخل مفاتيح X وسيتم تجهيز روابط Callback و Webhook.", "Enter your X keys and the Callback and Webhook URLs will be prepared.")
            }
          : isFacebook
          ? {
              title: t("فتح نافذة Meta", "Open the Meta window"),
              description: t("اختر صفحة Facebook ووافق على صلاحيات Messenger.", "Choose your Facebook page and approve Messenger permissions.")
            }
          : isTelegram
          ? {
              title: t("ربط Telegram", "Connect Telegram"),
              description: t("أدخل Bot Token وسيتم تفعيل Webhook تلقائياً.", "Enter the Bot Token and the webhook will be activated automatically.")
            }
          : isInstagram
            ? {
                title: t("ربط Instagram", "Connect Instagram"),
                description: t("افتح نافذة Meta واختر حساب Instagram والصلاحيات.", "Open the Meta window and choose the Instagram account and permissions.")
              }
            : isTikTok
              ? {
                  title: t("بيانات TikTok", "TikTok credentials"),
                  description: t("احفظ App Key وApp Secret وAccess Token بعد الموافقة.", "Save the App Key, App Secret, and Access Token after approval.")
                }
            : isSms
              ? {
                  title: t("بيانات تقنيات", "Taqnyat credentials"),
                  description: t("أدخل مفتاح API واسم المرسل المعتمد.", "Enter the API key and the approved sender name.")
                }
            : step;
      }

      return {
        title: isConnected ? step.title : t("بانتظار اكتمال الربط", "Waiting for the connection to complete"),
        description: isConnected ? t(`أصبحت قناة ${channelName} جاهزة الآن.`, `The ${channelName} channel is now ready.`) : t(`لم تكتمل قناة ${channelName} بعد.`, `The ${channelName} channel isn't set up yet.`)
      };
    });
  }, [isConnected, isEmail, isFacebook, isGmail, isGoogleMaps, isYoutube, isLinkedin, isSnapchat, isInstagram, isTelegram, isX, isTikTok, isSms, isWebsite, isZapier, wizardSteps, t]);

  useEffect(() => {
    if (!wizardModalOpen) return;
    let cancelled = false;
    loadedChannelRef.current = null;
    const isFirstLoad = !hasSelectedChannelRef.current;
    hasSelectedChannelRef.current = true;
    setLoading(true);
    fetch(`/api/settings/integration?channel=${apiChannel(selectedChannel)}`, { cache: "no-store" })
      .then((response) => { if (!response.ok) throw new Error("Channel settings unavailable"); return response.json(); })
      .then((data: IntegrationSettings) => {
        if (cancelled) return;
        if (!data.status || !data.provider) throw new Error("Invalid channel settings");
        loadedChannelRef.current = selectedChannel;
        setSettings(data);
        if (data.status === "connected") {
          setWizardStep(4);
        } else if (!isFirstLoad) {
          setWizardStep(selectedChannel === "instagram" || selectedChannel === "facebook" || selectedChannel === "telegram" || selectedChannel === "x" || selectedChannel === "tiktok" || selectedChannel === "sms" || selectedChannel === "whatsapp" || selectedChannel === "linkedin" ? 3 : selectedChannel === "google_maps" || selectedChannel === "gmail" || selectedChannel === "zapier" || selectedChannel === "website" ? 4 : 2);
        }
        onIntegrationChange?.(data);
      })
      .catch(() => { if (!cancelled) setSaveFeedback({ type: "error", text: language === "en" ? "Couldn't load channel settings. Try again." : "تعذر تحميل إعدادات القناة، حاول مرة أخرى" }); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [onIntegrationChange, selectedChannel, settingsRetry, language, wizardModalOpen]);

  useEffect(() => {
    if (!botSupportedChannels.includes(selectedChannel) || !wizardModalOpen) {
      setChannelBotEnabled(false);
      return;
    }

    let cancelled = false;
    fetch(`/api/bot/settings?channel=${selectedChannel}`)
      .then((response) => response.json())
      .then((data: { ok: boolean; data?: { enabled: boolean } }) => {
        if (!cancelled && data.ok) setChannelBotEnabled(Boolean(data.data?.enabled));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [selectedChannel, wizardModalOpen]);

  async function toggleChannelBot(target?: boolean) {
    if (!botSupportedChannels.includes(selectedChannel)) return;
    const next = target ?? !channelBotEnabled;
    if (next === channelBotEnabled) return;
    setChannelBotEnabled(next);
    setChannelBotLoading(true);
    await fetch(`/api/bot/settings?channel=${selectedChannel}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next })
    }).catch(() => {});
    setChannelBotLoading(false);
  }

  useEffect(() => {
    function readMetaMessage(data: unknown) {
      if (typeof data === "string") {
        try {
          return JSON.parse(data);
        } catch {
          return null;
        }
      }
      return data && typeof data === "object" ? data : null;
    }

    async function handleMetaMessage(event: MessageEvent) {
      console.log("[Linkly debug] window message event", { origin: event.origin, data: event.data });

      if (event.origin === window.location.origin && (event.data as { type?: string } | null)?.type === "audiencew:meta-connected") {
        setLoading(true);
        const response = await fetch(`/api/settings/integration?channel=${apiChannel(selectedChannel)}`);
        const data = await response.json() as IntegrationResponse;
        setSettings(data);
        onIntegrationChange?.(data);
        setSaveFeedback({
          type: data.status === "connected" ? "success" : "error",
          text: data.connectionMessage || (data.status === "connected" ? t("تم الاتصال بنجاح", "Connected successfully") : t("الربط غير مكتمل", "The connection isn't complete"))
        });
        setWizardStep(4);
        setLoading(false);
        setConnectingViaMeta(false);
        return;
      }

      if (!["https://www.facebook.com", "https://web.facebook.com", "https://business.facebook.com"].includes(event.origin)) {
        console.log("[Linkly debug] ignored postMessage from unexpected origin", event.origin, event.data);
        return;
      }

      const payload = readMetaMessage(event.data) as {
        type?: string;
        event?: string;
        data?: MetaSignupData;
      } | null;

      console.log("[Linkly debug] meta postMessage received", { origin: event.origin, raw: event.data, parsed: payload, selectedChannel });

      if (selectedChannel !== "whatsapp" || payload?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (payload.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") {
        // The number itself is looked up by the server; saving here would pair the new account with an old number.
        businessAppWabaRef.current = payload.data?.waba_id || "";
        signupFinishedRef.current = true;
        setConnectingViaMeta(true);
        setSaveFeedback({ type: "success", text: t("تم ربط تطبيق واتساب للأعمال، جاري إكمال الإعداد.", "The WhatsApp Business app is linked — finishing the setup.") });
        setWizardStep(4);
        return;
      }
      if (payload.event !== "FINISH") return;
      signupFinishedRef.current = true;

      setConnectingViaMeta(true);
      const metaData = payload.data ?? {};
      metaSignupDataRef.current = metaData;
      const patch: Partial<IntegrationSettings> = {
        status: "pending",
        wabaId: metaData.waba_id || metaData.whatsapp_business_account_id || settings.wabaId,
        phoneNumberId: metaData.phone_number_id || settings.phoneNumberId,
        phoneNumber: metaData.phone_number || settings.phoneNumber
      };

      const response = await fetch(`/api/settings/integration?channel=${apiChannel(selectedChannel)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      });
      const updatedSettings = await response.json() as IntegrationResponse;
      setSettings(updatedSettings);
      onIntegrationChange?.(updatedSettings);
      setSaveFeedback({ type: "success", text: t("تم استلام بيانات الرقم من Meta، جاري إكمال الربط.", "Received the number data from Meta — finishing the connection.") });
      setWizardStep(4);
    }

    window.addEventListener("message", handleMetaMessage);
    return () => window.removeEventListener("message", handleMetaMessage);
  }, [onIntegrationChange, selectedChannel, settings.phoneNumber, settings.phoneNumberId, settings.wabaId, t]);

  function updateField(field: keyof IntegrationSettings, value: string) {
    setSettings((current) => ({ ...current, [field]: value }));
  }

  async function copyValue(label: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    window.setTimeout(() => setCopied(""), 1600);
  }

  async function persistSettings() {
    if (loading || loadedChannelRef.current !== selectedChannel) {
      setSaveFeedback({ type: "error", text: t("انتظر تحميل إعدادات القناة قبل الحفظ", "Wait for channel settings to load before saving") });
      return;
    }
    // Any failure (network drop, timeout, an error page instead of JSON) must end in a visible message:
    // an exception here used to skip the caller's setSaving(false) and leave the button on "Saving..." for good.
    try {
      const response = await fetch(`/api/settings/integration?channel=${apiChannel(selectedChannel)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
        signal: AbortSignal.timeout(45_000)
      });
      const data = await response.json().catch(() => null) as IntegrationResponse | null;
      if (!response.ok || !data || !data.status) {
        const reason = (data as { message?: string } | null)?.message;
        setSaveFeedback({ type: "error", text: reason || t(`تعذر حفظ الإعدادات (رمز ${response.status}). حاول مرة أخرى، وإن تكرر تواصل مع الدعم.`, `Couldn't save the settings (code ${response.status}). Try again, and contact support if it repeats.`) });
        return;
      }
      setSettings(data);
      onIntegrationChange?.(data);
      setSaveFeedback({
        type: data.status === "connected" ? "success" : "error",
        text: data.connectionMessage || (data.status === "connected" ? t("تم الاتصال بنجاح", "Connected successfully") : t("الربط غير مكتمل", "The connection isn't complete"))
      });
      return data;
    } catch (error) {
      const timedOut = error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
      setSaveFeedback({ type: "error", text: timedOut ? t("انتهت مهلة الحفظ. تحقق من اتصالك وحاول مرة أخرى.", "Saving timed out. Check your connection and try again.") : t("تعذر الاتصال بالخادم. حاول مرة أخرى.", "Couldn't reach the server. Try again.") });
    }
  }

  async function regenerateWebhookToken() {
    const nextToken = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `audiencew_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    setSaving(true);
    const response = await fetch(`/api/settings/integration?channel=${apiChannel(selectedChannel)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...settings, verifyToken: nextToken })
    });
    const data = await response.json() as IntegrationResponse;
    setSettings(data);
    onIntegrationChange?.(data);
    setShowWebhookToken(true);
    setSaveFeedback({ type: "success", text: t("تم إنشاء توكن جديد والتوكن القديم لم يعد يعمل — حدّثه في إعدادات الويبهوك الخارجية قبل ما ينقطع الاستقبال.", "A new token was generated and the old one no longer works — update it in your external webhook settings before receiving stops.") });
    setSaving(false);
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await persistSettings();
    } finally {
      setSaving(false);
    }
  }

  async function resetIntegrationData() {
    setSaving(true);
    if (isGmail) {
      // Gmail's real connection lives in the separate email_integrations
      // table (oauthEmailStatus), not the generic integration_settings row
      // below - PATCHing only the generic row left the actual OAuth tokens
      // in place, so the account looked disconnected here but kept working.
      const response = await fetch("/api/email/integration", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "not_connected" })
      });
      const data = await response.json().catch(() => null);
      if (data) setOauthEmailStatus(data);
      setWizardStep(4);
      setSaveFeedback({ type: "error", text: t("تم مسح بيانات الربط", "The connection data was cleared") });
      setSaving(false);
      return;
    }
    // Meta channels (whatsapp/instagram/facebook) derive appId/configId from a
    // shared fallback chain (per-tenant value -> env var), and a stale saved
    // value here has repeatedly caused connect attempts to silently use the
    // wrong Meta app. Clear it on reset so the correct fallback takes over.
    // Other channels (X, Google Maps, TikTok's stored env, SMS) store real
    // per-tenant app credentials the user typed in themselves, so those must
    // survive a reset.
    const isMetaChannel = selectedChannel === "whatsapp" || selectedChannel === "instagram" || selectedChannel === "facebook";
    const response = await fetch(`/api/settings/integration?channel=${apiChannel(selectedChannel)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reset: true,
        status: "pending",
        businessName: "",
        wabaName: "",
        phoneNumber: "",
        phoneNumberId: "",
        wabaId: "",
        accessToken: "",
        googleAccountId: "",
        googleLocationId: "",
        googleRefreshToken: "",
        ...(isMetaChannel ? { appId: "", configId: "" } : {})
      })
    });
    const data = await response.json() as IntegrationResponse;
    setSettings(data);
    onIntegrationChange?.(data);
    setWizardStep(selectedChannel === "instagram" || selectedChannel === "facebook" || selectedChannel === "telegram" || selectedChannel === "x" || selectedChannel === "tiktok" || selectedChannel === "sms" || selectedChannel === "whatsapp" || selectedChannel === "linkedin" ? 3 : selectedChannel === "google_maps" || selectedChannel === "zapier" || selectedChannel === "website" ? 4 : 2);
    setSaveFeedback({ type: "error", text: data.connectionMessage || t("تم مسح بيانات الربط", "The connection data was cleared") });
    setSaving(false);
  }

  async function sendTestMessage() {
    setTestSending(true);
    setTestFeedback(null);

    const missingField =
      !settings.phoneNumberId.trim()
        ? "Phone Number ID"
        : !settings.accessToken.trim()
          ? "Access Token"
          : !testRecipient.trim()
            ? t("رقم المستلم", "Recipient number")
            : testTemplates.length
              ? (!testTemplateName.trim() ? t("القالب", "Template") : "")
              : (!testMessage.trim() ? t("نص الرسالة", "Message text") : "");

    if (missingField) {
      setTestFeedback({ type: "error", text: t(`${missingField} مطلوب قبل إرسال رسالة اختبار`, `${missingField} is required before sending a test message`) });
      setTestSending(false);
      return;
    }

    try {
      await persistSettings();

      const response = await fetch("/api/meta/test-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          testTemplates.length
            ? { phoneNumberId: settings.phoneNumberId, accessToken: settings.accessToken, to: testRecipient, templateName: testTemplateName }
            : { phoneNumberId: settings.phoneNumberId, accessToken: settings.accessToken, to: testRecipient, message: testMessage }
        )
      });
      const result = await response.json().catch(() => null);

      if (response.ok && result?.ok) {
        setTestFeedback({ type: "success", text: t("تم إرسال رسالة الاختبار. إذا رد العميل ستظهر محادثته داخل صندوق الوارد.", "The test message was sent. If the customer replies, their conversation will appear in the inbox.") });
      } else {
        setTestFeedback({ type: "error", text: result?.error || t("تعذر إرسال رسالة الاختبار", "Couldn't send the test message") });
      }
    } catch {
      setTestFeedback({ type: "error", text: t("تعذر الاتصال بالسيرفر، تأكد من اتصالك بالإنترنت وحاول من جديد", "Couldn't reach the server, check your internet connection and try again") });
    } finally {
      setTestSending(false);
    }
  }

  async function loadBusinessProfile() {
    setBusinessProfileLoading(true);
    setBusinessProfileFeedback(null);
    try {
      const response = await fetch("/api/meta/business-profile");
      const result = await response.json().catch(() => null);
      if (response.ok && result?.ok) {
        const profile = result.data || {};
        const websites: string[] = Array.isArray(profile.websites) ? profile.websites : [];
        setBusinessProfile({
          about: profile.about || "",
          address: profile.address || "",
          description: profile.description || "",
          email: profile.email || "",
          vertical: profile.vertical || "",
          website1: websites[0] || "",
          website2: websites[1] || ""
        });
        setBusinessProfilePictureUrl(profile.profile_picture_url || "");
      } else {
        setRegistrationNeeded(String(result?.error || "").includes("133010"));
        setBusinessProfileFeedback({ type: "error", text: result?.error || t("تعذر جلب الملف التجاري من Meta", "Couldn't load the business profile from Meta") });
      }
    } catch {
      setBusinessProfileFeedback({ type: "error", text: t("تعذر الاتصال بالسيرفر، تأكد من اتصالك بالإنترنت وحاول من جديد", "Couldn't reach the server, check your internet connection and try again") });
    } finally {
      setBusinessProfileLoading(false);
    }
  }

  async function handleBusinessProfilePictureChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      setBusinessProfilePictureDataUrl(dataUrl);
      setBusinessProfilePictureUrl(dataUrl);
    };
    reader.readAsDataURL(file);
  }

  async function saveBusinessProfile() {
    setBusinessProfileSaving(true);
    setBusinessProfileFeedback(null);

    try {
      const response = await fetch("/api/meta/business-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          about: businessProfile.about,
          address: businessProfile.address,
          description: businessProfile.description,
          email: businessProfile.email,
          vertical: businessProfile.vertical,
          websites: [businessProfile.website1, businessProfile.website2],
          profilePictureDataUrl: businessProfilePictureDataUrl || undefined
        })
      });
      const result = await response.json().catch(() => null);

      if (response.ok && result?.ok) {
        setBusinessProfileFeedback({ type: "success", text: result.data?.message || t("تم حفظ الملف التجاري بنجاح.", "The business profile was saved successfully.") });
        setBusinessProfilePictureDataUrl("");
        void loadBusinessProfile();
      } else {
        setRegistrationNeeded(String(result?.error || "").includes("133010"));
        setBusinessProfileFeedback({ type: "error", text: result?.error || t("تعذر حفظ الملف التجاري", "Couldn't save the business profile") });
      }
    } catch {
      setBusinessProfileFeedback({ type: "error", text: t("تعذر الاتصال بالسيرفر، تأكد من اتصالك بالإنترنت وحاول من جديد", "Couldn't reach the server, check your internet connection and try again") });
    } finally {
      setBusinessProfileSaving(false);
    }
  }

  // Whether Meta shows the number as Connected; when it is not, the card says why and offers a retry.
  async function loadNumberRegistration() {
    try {
      const response = await fetch("/api/meta/whatsapp-registration", { cache: "no-store" });
      const result = await response.json().catch(() => null) as { ok?: boolean; data?: { status?: string; message?: string } } | null;
      if (response.ok && result?.ok && result.data?.status) setNumberRegistration({ status: result.data.status, message: result.data.message || "" });
    } catch {
      // Best effort: the banner just stays hidden.
    }
  }

  async function retryNumberRegistration() {
    if (retryingRegistration) return;
    setRetryingRegistration(true);
    try {
      const response = await fetch("/api/meta/whatsapp-registration", { method: "POST" });
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: string; data?: { status?: string; message?: string } } | null;
      if (!response.ok || !result?.ok) {
        setNumberRegistration({ status: "failed", message: result?.error || t("تعذر إعادة المحاولة الآن", "Could not retry right now") });
      } else {
        setNumberRegistration({ status: result.data?.status || "failed", message: result.data?.message || "" });
      }
    } catch {
      setNumberRegistration({ status: "failed", message: t("تعذر الاتصال بالخادم، حاول بعد قليل", "Could not reach the server, try again later") });
    } finally {
      setRetryingRegistration(false);
    }
  }

  async function registerWhatsAppPhone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (registeringPhone || !/^\d{6}$/.test(registrationPin)) return;
    setRegisteringPhone(true);
    setBusinessProfileFeedback(null);
    try {
      const response = await fetch("/api/meta/whatsapp-register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: registrationPin })
      });
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: string; data?: { message?: string } } | null;
      setRegistrationPin("");
      if (!response.ok || !result?.ok) {
        setBusinessProfileFeedback({ type: "error", text: result?.error || t("تعذر تسجيل الرقم لدى Meta", "Meta could not register the number") });
        return;
      }
      setRegistrationNeeded(false);
      setNumberRegistration({ status: "registered", message: "" });
      setBusinessProfileFeedback({ type: "success", text: result.data?.message || t("تم تسجيل الرقم لدى Meta", "The number is registered with Meta") });
    } catch {
      setRegistrationPin("");
      setBusinessProfileFeedback({ type: "error", text: t("تعذر الاتصال بالخادم، حاول بعد قليل", "Could not reach the server, try again later") });
    } finally {
      setRegisteringPhone(false);
    }
  }

  async function openMetaWindow(channelOverride?: SelectableChannelId, whatsappMode: "api" | "business_app" = "api") {
    if (typeof window === "undefined") return false;
    const channel = channelOverride ?? selectedChannel;

    if (channel === "whatsapp") {
      const appId = techProviderMetaAppId;
      const configId = techProviderMetaConfigId;

      if (!appId) {
        notify(t("تحتاج App ID من تطبيق Meta لتشغيل الربط المباشر. احفظه في إعدادات الاستضافة ثم حاول من جديد.", "You need an App ID from your Meta app to run the direct connection. Save it in your hosting settings, then try again."), "error");
        return false;
      }

      if (!configId) {
        notify(t("تحتاج Configuration ID من Meta لتشغيل Embedded Signup وإنشاء/ربط حافظة الأعمال والرقم تلقائياً.", "You need a Configuration ID from Meta to run Embedded Signup and automatically create/link the business portfolio and number."), "error");
        return false;
      }

      await loadFacebookSdk(appId);
      const w = window as FacebookWindow;
      if (!w.FB) {
        notify(t("تعذر تحميل نافذة Meta. تأكد من اتصالك بالإنترنت وحاول من جديد.", "Couldn't load the Meta window. Check your internet connection and try again."), "error");
        return false;
      }

      // FB.login()'s embedded-signup popup never navigates through
      // /api/meta/connect, so that route's CSRF state cookie is never set
      // for this flow. Mint the same signed state here instead, right
      // before opening the popup, so the callback can still verify it.
      let signupState = "";
      try {
        const stateResponse = await fetch("/api/meta/whatsapp-signup-state", { headers: { Accept: "application/json" } });
        const stateData = await stateResponse.json() as { ok: boolean; state?: string };
        signupState = stateData?.state || "";
      } catch {
        signupState = "";
      }
      if (!signupState) {
        notify(t("تعذر بدء طلب الربط الآمن. حاول من جديد.", "Couldn't start the secure connection request. Please try again."), "error");
        return false;
      }

      businessAppWabaRef.current = "";
      signupFinishedRef.current = false;
      // The SDK refuses an async function here, so the work is started from a plain one.
      const finishSignup = async (code: string) => {
        // Meta's "finished" message normally arrives first; give it a moment when it has not.
        for (let attempt = 0; attempt < 10 && !signupFinishedRef.current; attempt += 1) await new Promise((resolve) => window.setTimeout(resolve, 300));
        const businessApp = businessAppWabaRef.current ? `&business_app=1&waba_id=${encodeURIComponent(businessAppWabaRef.current)}` : "";
        try {
          const response = await fetch(`/api/meta/callback?channel=whatsapp&code=${encodeURIComponent(code)}&state=${encodeURIComponent(signupState)}${businessApp}`, {
            headers: { Accept: "application/json" }
          });
          const result = await response.json().catch(() => null) as { error?: string } | null;
          if (!response.ok && result?.error) notify(result.error, "error");
        } finally {
          window.postMessage({ type: "audiencew:meta-connected" }, window.location.origin);
        }
      };

      w.FB.login(
        (response: { authResponse?: { code?: string } }) => {
          const code = response?.authResponse?.code;
          if (code) void finishSignup(code);
        },
        {
          config_id: configId,
          response_type: "code",
          override_default_response_type: true,
          extras: {
            sessionInfoVersion: "3",
            version: "v4",
            setup: {},
            // Asking for this is what lets Meta offer the Business app number; a plain API number is connected without it.
            ...(whatsappMode === "business_app" ? { featureType: "whatsapp_business_app_onboarding" } : {}),
            is_hosted_es: true
          }
        }
      );

      return true;
    }

    const metaUrl = `/api/meta/connect?channel=${channel}`;
    const metaWindow = window.open(metaUrl, "audiencew-meta-connect", "width=960,height=780");
    if (!metaWindow) {
      window.location.assign(new URL(metaUrl, window.location.origin).toString());
    }
    return true;
  }

  async function connectXAccount() {
    // No key check here: the server uses the platform's own X app (X_CLIENT_ID / X_CLIENT_SECRET) when it has one, and
    // sends back ?x=missing-app-keys, which is explained above, when neither the platform nor the workspace has keys.
    await persistSettings();
    window.location.assign(new URL("/api/x/connect", window.location.origin).toString());
  }

  // Re-runs the same webhook/subscription setup done right after connecting
  // X - it's idempotent (checks what already exists before creating
  // anything), so this doubles as a status check: an empty "created" list
  // means realtime delivery is already active, while an error here is
  // exactly why messages have been falling back to the slower periodic
  // poll instead of arriving instantly.
  // Encrypted X conversations (X Chat): reading them needs the account's own chat keys, created here and registered with X.
  async function loadXChatStatus() {
    try {
      const response = await fetch("/api/x/chat/status", { cache: "no-store" });
      const payload = await response.json().catch(() => null) as { ok?: boolean; data?: { enabled?: boolean } } | null;
      if (response.ok && payload?.ok) setXChatEnabled(Boolean(payload.data?.enabled));
    } catch {
      // the button simply keeps its default label
    }
  }

  async function enableXChat() {
    const confirmed = await confirmDialog(t(
      "سيتم إنشاء مفاتيح تشفير لحساب X هذا وتسجيلها عند X ليقرأ لنكلي المحادثات المشفّرة. قد تتأثر محادثات الحساب المشفّرة القديمة، وقد يطلب تطبيق X إعادة ضبطها. هل تريد المتابعة؟",
      "This creates chat encryption keys for this X account and registers them with X so Linkly can read encrypted conversations. The account's older encrypted conversations may be affected, and the X app may ask to reset them. Continue?"
    ), { cancelLabel: t("تراجع", "Cancel") });
    if (!confirmed) return;
    setXChatBusy(true);
    setSaveFeedback(null);
    try {
      const response = await fetch("/api/x/chat/enable", { method: "POST" });
      const payload = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
      if (response.ok && payload?.ok) {
        setXChatEnabled(true);
        setSaveFeedback({ type: "success", text: t("تم تفعيل الرسائل المشفّرة. اضغط «مزامنة المشفّرة الآن» بعد أن يرسل لك أحد رسالة.", "Encrypted messages are on. Press “Sync encrypted now” after someone messages you.") });
      } else {
        setSaveFeedback({ type: "error", text: payload?.error || t("تعذر تفعيل الرسائل المشفّرة.", "Could not enable encrypted messages.") });
      }
    } finally {
      setXChatBusy(false);
    }
  }

  async function syncXChatNow() {
    setXChatBusy(true);
    setSaveFeedback(null);
    try {
      const response = await fetch("/api/x/chat/sync", { method: "POST" });
      const payload = await response.json().catch(() => null) as { ok?: boolean; error?: string; data?: { stored?: number; conversations?: number; undecryptable?: number; skipped?: string; errors?: string[] } } | null;
      const data = payload?.data;
      if (response.ok && payload?.ok && data) {
        const detail = data.errors?.length ? ` — ${data.errors[0]}` : "";
        setSaveFeedback({
          type: data.errors?.length ? "error" : "success",
          text: data.skipped
            ? t("الرسائل المشفّرة غير مفعّلة بعد.", "Encrypted messages are not enabled yet.")
            : t(`المحادثات: ${data.conversations ?? 0} · رسائل جديدة: ${data.stored ?? 0} · تعذر فكّها: ${data.undecryptable ?? 0}${detail}`, `Conversations: ${data.conversations ?? 0} · new messages: ${data.stored ?? 0} · could not decrypt: ${data.undecryptable ?? 0}${detail}`)
        });
      } else {
        setSaveFeedback({ type: "error", text: payload?.error || t("تعذرت المزامنة.", "Sync failed.") });
      }
    } finally {
      setXChatBusy(false);
    }
  }

  useEffect(() => {
    if (isX && isConnected) void loadXChatStatus();
  }, [isX, isConnected]);

  async function checkXRealtimeStatus() {
    setCheckingXRealtime(true);
    try {
      const response = await fetch("/api/x/realtime/setup", { method: "POST" });
      const data = await response.json() as { ok: boolean; created?: string[]; error?: string };
      if (data.ok) {
        const createdCount = data.created?.length || 0;
        setSaveFeedback({
          type: "success",
          text: createdCount
            ? t(`تم تفعيل الاستقبال اللحظي (${createdCount} اشتراك جديد).`, `Realtime delivery activated (${createdCount} new subscription${createdCount === 1 ? "" : "s"}).`)
            : t("الاستقبال اللحظي شغال بالفعل ✓", "Realtime delivery is already active ✓")
        });
      } else {
        setSaveFeedback({ type: "error", text: data.error || t("تعذر تفعيل الاستقبال اللحظي", "Couldn't activate realtime delivery") });
      }
    } catch {
      setSaveFeedback({ type: "error", text: t("تعذر الاتصال بالخادم", "Couldn't reach the server") });
    } finally {
      setCheckingXRealtime(false);
    }
  }

  function connectTikTokAccount() {
    if (typeof window === "undefined") return;
    const tiktokWindow = window.open("/api/tiktok/connect", "audiencew-tiktok-connect", "width=520,height=760");
    if (!tiktokWindow) {
      window.location.assign(new URL("/api/tiktok/connect", window.location.origin).toString());
    }
  }

  function connectGmail() {
    // Google's OAuth pages send Cross-Origin-Opener-Policy headers that sever
    // window.opener even for a real popup, so the callback's postMessage
    // path can't be relied on - it ends up stuck open showing the full
    // dashboard instead of closing. A plain full-page redirect avoids that
    // orphaned window; the fallback query params it returns with
    // (?channel=email&gmail=connected) are recognized on mount below to land
    // straight back on Gmail's connected view.
    window.location.assign(new URL("/api/email/oauth/gmail", window.location.origin).toString());
  }

  async function connectGoogleMaps() {
    window.location.assign(new URL("/api/google/connect", window.location.origin).toString());
  }

  async function connectYoutube() {
    window.location.assign(new URL("/api/youtube/connect", window.location.origin).toString());
  }

  async function connectLinkedin() {
    window.location.assign(new URL("/api/linkedin/connect", window.location.origin).toString());
  }

  async function connectSnapchat() {
    window.location.assign(new URL("/api/snapchat/connect", window.location.origin).toString());
  }

  async function syncGoogleReviews() {
    const response = await fetch("/api/google/reviews/sync", { method: "POST" });
    const result = await response.json().catch(() => null) as { ok?: boolean; synced?: number; error?: string } | null;
    if (response.ok && result?.ok) {
      setSaveFeedback({ type: "success", text: t(`تمت مزامنة ${result.synced ?? 0} تقييم من Google`, `Synced ${result.synced ?? 0} reviews from Google`) });
    } else {
      setSaveFeedback({ type: "error", text: result?.error || t("تعذر مزامنة تقييمات Google", "Couldn't sync Google reviews") });
    }
  }

  function renderWizardContent() {
    if (loading) return <p role="status">{t("جاري تحميل إعدادات القناة…", "Loading channel settings…")}</p>;
    if (loadedChannelRef.current !== selectedChannel) return <div role="alert">{t("تعذر تحميل إعدادات القناة", "Couldn't load channel settings")} <button className="btn soft" type="button" onClick={() => setSettingsRetry((value) => value + 1)}>{t("إعادة المحاولة", "Retry")}</button></div>;
    if (isConnected) {
      return (
        <div className="meta-wizard-panel">
          <div className="connected-channel-note">
            <b>{isWebsite ? t("ودجت الموقع جاهز", "Website widget ready") : isSms ? t("SMS متصل", "SMS connected") : isTikTok ? t("TikTok متصل", "TikTok connected") : isGmail ? t("Gmail متصل", "Gmail connected") : isZapier ? t("Zapier متصل", "Zapier connected") : isGoogleMaps ? t("خرائط Google متصلة", "Google Maps connected") : isYoutube ? t("يوتيوب متصل", "YouTube connected") : isLinkedin ? t("لينكد إن متصل", "LinkedIn connected") : isSnapchat ? t("سناب شات متصل", "Snapchat connected") : isX ? t("X متصل", "X connected") : isTelegram ? t("تيليجرام متصل", "Telegram connected") : isFacebook ? t("فيسبوك متصل", "Facebook connected") : isInstagram ? t("Instagram متصل", "Instagram connected") : t("واتساب متصل", "WhatsApp connected")}</b>
            <span>
              {isGmail && oauthEmailStatus?.emailAddress
                ? t(`الحساب المتصل: ${oauthEmailStatus.emailAddress}`, `Connected account: ${oauthEmailStatus.emailAddress}`)
                : isTikTok && settings.wabaName
                  ? t(
                      `الحساب المتصل: ${settings.wabaName}${settings.phoneNumber ? ` · ${Number(settings.phoneNumber).toLocaleString("en-US")} متابع` : ""}`,
                      `Connected account: ${settings.wabaName}${settings.phoneNumber ? ` · ${Number(settings.phoneNumber).toLocaleString("en-US")} followers` : ""}`
                    )
                  : isLinkedin && settings.linkedinOrgName
                    ? t(`الصفحة المربوطة: ${settings.linkedinOrgName}`, `Connected Page: ${settings.linkedinOrgName}`)
                    : t("يمكنك تعديل البيانات أو مسح الربط من قسم بيانات الربط والويبهوك بالأسفل.", "You can edit the data or clear the connection from the connection and webhook section below.")}
            </span>
            {!isEmail && !isGoogleMaps && !isYoutube && !isLinkedin && !isSnapchat && !isX && !isTelegram && !isWebsite && !isSms ? (
              isWhatsApp ? <WhatsAppConnectChoice compact onConnect={(mode) => void openMetaWindow(undefined, mode)} /> : <button type="button" onClick={() => isTikTok ? connectTikTokAccount() : openMetaWindow()}>
                {isTikTok ? t("ربط حساب TikTok آخر", "Connect another TikTok account") : isFacebook ? t("ربط صفحة Facebook", "Connect a Facebook page") : isInstagram ? t("ربط Instagram", "Connect Instagram") : t("ربط واتساب جديد", "Connect a new WhatsApp number")}
              </button>
            ) : null}
          </div>
          {isWhatsApp ? <WhatsAppBusinessAppStatus connected={isConnected} /> : null}
          {isInstagram ? <InstagramCommentSync /> : null}
          {isTikTok ? <InstagramCommentSync channel="tiktok" /> : null}
          {isLinkedin ? <LinkedinPagePicker connected onSelected={() => setSettingsRetry((value) => value + 1)} /> : null}
          {botSupportedChannels.includes(selectedChannel) ? (
            <div className="channel-bot-picker">
              <span>{t("وكيل الرد التلقائي لهذه القناة", "Auto-reply agent for this channel")}</span>
              <div className="channel-bot-toggle" role="group" aria-label={t("وكيل الرد التلقائي لهذه القناة", "Auto-reply agent for this channel")}>
                <button
                  type="button"
                  className={!channelBotEnabled ? "active" : ""}
                  disabled={channelBotLoading}
                  onClick={() => toggleChannelBot(false)}
                >
                  {t("بدون (رد يدوي فقط)", "Off (manual replies only)")}
                </button>
                <button
                  type="button"
                  className={channelBotEnabled ? "active" : ""}
                  disabled={channelBotLoading}
                  onClick={() => toggleChannelBot(true)}
                >
                  {t("الرد الآلي مفعّل", "Auto-reply enabled")}
                </button>
              </div>
              <small>{t('عدّل خطوات الرد من صفحة "الرد الآلي" في القائمة الجانبية.', 'Edit the reply flow from the "Auto-Reply" page in the sidebar.')}</small>
            </div>
          ) : null}
        </div>
      );
    }

    if (wizardStep === 1) {
      return (
        <div className="meta-wizard-panel">
          <div className="meta-wizard-title">
            <h3>{t("اختر قناة", "Choose a channel")}</h3>
            <p>{t("اختر الخدمة التي تريد ربطها مع المنصة.", "Choose the service you want to connect to the platform.")}</p>
          </div>
          <div className="channel-grid">
            {shownChannels.map((channel) => {
              // A channel being finished shows in the picker too, with its lock.
              const soon = isHiddenChannel(channel.id) && temporarilyLockedChannelIds.has(channel.id);
              return (
              <button
                className={`channel-card ${channel.id === selectedChannel ? "selected" : ""} ${channel.active && !soon ? "" : "disabled"} ${planLockedChannel(channel.id) ? "plan-locked" : ""}`}
                key={channel.id}
                type="button"
                disabled={!channel.active || soon}
                onClick={() => {
                  const lockedKey = planLockedChannel(channel.id);
                  if (lockedKey) {
                    promptForChannel(lockedKey, channel.title);
                    return;
                  }
                  if (channel.id === "whatsapp" || channel.id === "instagram" || channel.id === "facebook" || channel.id === "telegram" || channel.id === "x" || channel.id === "google_maps" || channel.id === "gmail" || channel.id === "website" || channel.id === "tiktok" || channel.id === "sms" || channel.id === "youtube" || channel.id === "linkedin") {
                    setSelectedChannel(channel.id);
                    // Step 2 doesn't exist for any channel - go straight to
                    // the real connect step (3), or step 4 for channels
                    // whose only "setup" is entering data directly.
                    setWizardStep(channel.id === "instagram" || channel.id === "facebook" || channel.id === "telegram" || channel.id === "x" || channel.id === "tiktok" || channel.id === "sms" || channel.id === "whatsapp" || channel.id === "google_maps" || channel.id === "youtube" || channel.id === "linkedin" ? 3 : 4);
                  }
                }}
              >
                <span className={`channel-icon channel-icon-${channel.id}`}>
                  <ChannelIcon id={channel.id} />
                </span>
                <b>{channel.title}</b>
                <small>{soon ? `🔒 ${t("قريباً", "Coming soon")}` : channel.description}</small>
              </button>
              );
            })}
          </div>
        </div>
      );
    }

    if (wizardStep === 3) {
      if (isEmail) {
        return (
          <div className="meta-wizard-panel">
            <div className="meta-signup-card">
              <span className="provider-round-icon">@</span>
              <h3>{t("ربط البريد الإلكتروني", "Connect email")}</h3>
              <p>{t("اربط أي مزود بريد عبر Webhook. أي رسالة تصل للرابط ستظهر كمحادثة بريد داخل المنصة.", "Connect any email provider via webhook. Any message that reaches the link will appear as an email conversation in the platform.")}</p>
              <div className="telegram-steps">
                <div><span>1</span><b>{t("احفظ بريد الإرسال", "Save the sending address")}</b><small>{t("اكتب اسم المرسل والبريد الذي سيظهر للعميل.", "Enter the sender name and the email address customers will see.")}</small></div>
                <div><span>2</span><b>{t("انسخ Webhook", "Copy the webhook")}</b><small>{t(`استخدم ${publicAppUrl}/api/email/inbound في Zapier أو Make.`, `Use ${publicAppUrl}/api/email/inbound in Zapier or Make.`)}</small></div>
                <div><span>3</span><b>{t("أضف Secret Token", "Add a Secret Token")}</b><small>{t("أرسله في Header باسم x-audiencew-email-secret.", "Send it in a header named x-audiencew-email-secret.")}</small></div>
                <div><span>4</span><b>{t("جرّب رسالة", "Try a message")}</b><small>{t("أرسل بيانات from و subject و text وستظهر في المحادثات.", "Send the from, subject, and text fields, and it will appear in the conversations.")}</small></div>
              </div>
              <button type="button" onClick={() => setWizardStep(4)}>
                {t("إدخال بيانات البريد", "Enter email details")}
              </button>
            </div>
          </div>
        );
      }

      if (isGoogleMaps) {
        return (
          <div className="meta-wizard-panel">
            <div className="meta-signup-card">
              <span className="provider-round-icon">G</span>
              <h3>{t("ربط خرائط جوجل", "Connect Google Maps")}</h3>
              <p>{t("اربط ملف نشاطك التجاري على جوجل حتى تظهر تقييمات الموقع داخل صندوق المحادثات وتقدر ترد عليها من المنصة.", "Connect your Google Business Profile so location reviews appear in the inbox and you can reply to them from the platform.")}</p>
              <div className="google-business-summary">
                <div>
                  <span>{t("حالة الربط", "Connection status")}</span>
                  <b>{statusLabel(settings.status, t)}</b>
                </div>
                <div>
                  <span>{t("النشاط التجاري", "Business")}</span>
                  <b>{settings.wabaName || settings.businessName || t("لم يتم تحديد النشاط بعد", "No business selected yet")}</b>
                </div>
                <p>{settings.phoneNumber || t("اضغط ربط جوجل واختر الحساب الذي يدير النشاط التجاري.", "Click Connect Google and choose the account that manages the business.")}</p>
              </div>
              <button type="button" onClick={connectGoogleMaps}>
                {t("ربط جوجل", "Connect Google")}
              </button>
            </div>
          </div>
        );
      }

      if (isYoutube) {
        return (
          <div className="meta-wizard-panel">
            <div className="meta-signup-card">
              <span className="provider-round-icon channel-icon-youtube">
                <ChannelIcon id="youtube" />
              </span>
              <h3>{t("ربط يوتيوب", "Connect YouTube")}</h3>
              <p>{t("اربط قناتك على يوتيوب حتى تظهر تعليقات فيديوهاتك داخل صندوق المحادثات وتقدر ترد عليها من المنصة.", "Connect your YouTube channel so comments on your videos appear in the inbox and you can reply to them from the platform.")}</p>
              <div className="google-business-summary">
                <div>
                  <span>{t("حالة الربط", "Connection status")}</span>
                  <b>{statusLabel(settings.status, t)}</b>
                </div>
                <div>
                  <span>{t("القناة", "Channel")}</span>
                  <b>{settings.youtubeChannelTitle || t("لم يتم اختيار قناة بعد", "No channel selected yet")}</b>
                </div>
                <p>{t("اضغط ربط يوتيوب واختر القناة التي تديرها.", "Click Connect YouTube and choose the channel you manage.")}</p>
              </div>
              <button type="button" onClick={connectYoutube}>
                {t("ربط يوتيوب", "Connect YouTube")}
              </button>
            </div>
          </div>
        );
      }

      if (isLinkedin) {
        return (
          <div className="meta-wizard-panel">
            <div className="meta-signup-card">
              <span className="provider-round-icon channel-icon-linkedin">
                <ChannelIcon id="linkedin" />
              </span>
              <h3>{t("ربط لينكد إن", "Connect LinkedIn")}</h3>
              <p>{t("اربط صفحة شركتك على لينكد إن حتى تظهر تعليقات منشوراتك داخل صندوق المحادثات وتقدر ترد عليها من المنصة. يتطلب هذا موافقة لينكد إن المسبقة على تطبيقك لاستخدام Community Management API.", "Connect your LinkedIn Company Page so comments on your posts appear in the inbox and you can reply to them from the platform. This requires LinkedIn's prior approval of your app for the Community Management API.")}</p>
              <div className="google-business-summary">
                <div>
                  <span>{t("حالة الربط", "Connection status")}</span>
                  <b>{statusLabel(settings.status, t)}</b>
                </div>
                <div>
                  <span>{t("الصفحة", "Page")}</span>
                  <b>{settings.linkedinOrgName || t("لم يتم اختيار صفحة بعد", "No page selected yet")}</b>
                </div>
                <p>{t("اضغط ربط لينكد إن وسجّل الدخول بحساب يدير صفحة الشركة.", "Click Connect LinkedIn and sign in with an account that administers the Company Page.")}</p>
              </div>
              <LinkedinPagePicker connected={false} onSelected={() => setSettingsRetry((value) => value + 1)} />
              <button type="button" onClick={connectLinkedin}>
                {t("ربط لينكد إن", "Connect LinkedIn")}
              </button>
            </div>
          </div>
        );
      }

      if (isSnapchat) {
        return (
          <div className="meta-wizard-panel">
            <div className="meta-signup-card">
              <span className="provider-round-icon channel-icon-snapchat">
                <ChannelIcon id="snapchat" />
              </span>
              <h3>{t("ربط سناب شات", "Connect Snapchat")}</h3>
              <p>{t("اربط حسابك الإعلاني على سناب شات حتى تصل نماذج Lead Generation الأصلية إلى صندوق المحادثات تلقائيًا. يتطلب هذا موافقة سناب شات المسبقة على تطبيقك لاستخدام Marketing API.", "Connect your Snapchat ad account so native Lead Generation form submissions land in the inbox automatically. This requires Snapchat's prior approval of your app for the Marketing API.")}</p>
              <div className="google-business-summary">
                <div>
                  <span>{t("حالة الربط", "Connection status")}</span>
                  <b>{statusLabel(settings.status, t)}</b>
                </div>
                <div>
                  <span>{t("الحساب الإعلاني", "Ad account")}</span>
                  <b>{settings.snapchatOrgName || t("لم يتم اختيار حساب بعد", "No account selected yet")}</b>
                </div>
                <p>{t("اضغط ربط سناب شات وسجّل الدخول بحساب يدير الحساب الإعلاني.", "Click Connect Snapchat and sign in with an account that manages the ad account.")}</p>
              </div>
              <button type="button" onClick={connectSnapchat}>
                {t("ربط سناب شات", "Connect Snapchat")}
              </button>
            </div>
          </div>
        );
      }

      if (isTelegram) {
        return (
          <div className="meta-wizard-panel">
            <form className="channel-quick-form" onSubmit={saveSettings}>
              <span className="provider-round-icon channel-icon-telegram">
                <ChannelIcon id="telegram" />
              </span>
              <h3>{t("ربط تيليجرام", "Connect Telegram")}</h3>
              <p>{t("أنشئ بوتًا عبر BotFather@ (الأمر newbot/) وانسخ التوكن. معرّف الدردشة: username@ للقناة، أو رقم الدردشة لرسائل العملاء.", "Create a bot via @BotFather (the /newbot command) and copy the token. Chat handle: @username for a channel, or the chat ID for customer messages.")}</p>
              <label>
                {t("توكن البوت", "Bot Token")}
                <input dir="ltr" value={settings.accessToken} onChange={(event) => updateField("accessToken", event.target.value)} placeholder="123456789:AA..." required />
              </label>
              <label>
                {t("معرّف الدردشة / القناة", "Channel handle / chat ID")}
                <input dir="ltr" value={settings.wabaName} onChange={(event) => updateField("wabaName", event.target.value)} placeholder="@mychannel" required />
              </label>
              {saveFeedback ? <p className={saveFeedback.type === "success" ? "form-success" : "form-error"}>{saveFeedback.text}</p> : null}
              <div className="channel-quick-form-actions">
                <button className="btn primary" type="submit" disabled={saving}>{saving ? t("جاري الربط...", "Connecting...") : t("ربط", "Connect")}</button>
                <button className="btn soft" type="button" onClick={() => setWizardModalOpen(false)}>{t("إلغاء", "Cancel")}</button>
              </div>
            </form>
          </div>
        );
      }

      if (isX) {
        return (
          <div className="meta-wizard-panel">
            <div className="meta-signup-card">
              <span className="provider-round-icon channel-icon-x">
                <ChannelIcon id="x" />
              </span>
              <h3>{t("ربط حساب إكس", "Connect X")}</h3>
              <p>{t("اضغط ربط إكس، سجّل الدخول ووافق على الصلاحيات، ويرجعك الموقع تلقائيًا بعد الربط.", "Click Connect X, log in and approve the permissions, and you'll be brought back here automatically once connected.")}</p>
              <ul>
                <li>{t("لا حاجة لأي إعداد يدوي", "No manual configuration required")}</li>
                <li>{t("تفويض آمن للحساب", "Secure OAuth based authentication")}</li>
              </ul>
              <button type="button" onClick={connectXAccount}>
                {t("ربط إكس", "Connect X")}
              </button>
            </div>
          </div>
        );
      }

      if (isTikTok) {
        return (
          <div className="meta-wizard-panel">
            <div className="meta-signup-card">
              <span className="provider-round-icon">T</span>
              <h3>{t("ربط حساب تيك توك", "Connect a TikTok account")}</h3>
              <p>{t("سجّل الدخول بحساب تيك توك الخاص بنشاطك التجاري وسيتم حفظ بيانات الحساب تلقائياً.", "Log in with your business's TikTok account and the account details will be saved automatically.")}</p>
              <button type="button" onClick={connectTikTokAccount}>
                {t("تسجيل الدخول عبر تيك توك", "Log in with TikTok")}
              </button>
            </div>
          </div>
        );
      }

      if (isSms) {
        return (
          <div className="meta-wizard-panel">
            <div className="meta-signup-card">
              <span className="provider-round-icon">#</span>
              <h3>{t("ربط الرسائل النصية عبر تقنيات", "Connect SMS via Taqnyat")}</h3>
              <p>{t("اربط حساب تقنيات لإرسال الرسائل النصية لعملائك. استقبال الردود قيد التجهيز، لكن الإرسال يعمل مباشرة بعد حفظ مفتاح API واسم المرسل.", "Connect a Taqnyat account to send SMS messages to your customers. Receiving replies is still in development, but sending works right away once you save the API key and sender name.")}</p>
              <button type="button" onClick={() => setWizardStep(4)}>
                {t("إدخال بيانات تقنيات", "Enter Taqnyat details")}
              </button>
            </div>
          </div>
        );
      }

      return (
        <div className="meta-wizard-panel">
          <div className="meta-signup-card">
            <span className={`provider-round-icon${!isInstagram && !isFacebook ? " channel-icon-whatsapp" : ""}`}>
              {isInstagram ? "◎" : isFacebook ? "f" : <ChannelIcon id="whatsapp" />}
            </span>
            <h3>{isInstagram ? t("ربط Instagram", "Connect Instagram") : isFacebook ? t("ربط صفحة Facebook", "Connect Facebook Page") : t("إعداد سريع عبر Meta", "Quick setup with Meta")}</h3>
            <p>
              {isInstagram
                ? t("سجّل الدخول بحساب Instagram احترافي وامنح صلاحية إدارة التعليقات، لتظهر الرسائل والتعليقات في صندوق المحادثات وترد عليها من لنكلي.", "Sign in with a professional Instagram account and grant comment-management access to view messages and comments in the inbox and reply from Linkly.")
                : isFacebook
                  ? t("اربط صفحة Facebook حتى تظهر رسائل Messenger داخل صندوق المحادثات وتقدر ترد عليها من المنصة.", "Connect your Facebook page so Messenger messages appear in the inbox and you can reply to them from the platform.")
                : t("اختر الطريقة التي تناسب رقمك. في الحالتين تُفتح نافذة Meta لتسجيل الدخول بحساب فيسبوك الذي تدير به نشاطك.", "Pick the way that fits your number. Either one opens a Meta window where you log in with the Facebook account that manages your business.")}
            </p>
            <ul>
              <li>{isInstagram ? t("يتطلب حساب Instagram احترافي (Professional)", "Instagram professional account required") : isFacebook ? t("يتطلب صلاحية مسؤول على صفحة Facebook", "Facebook Page admin access required") : t("لا حاجة لأي إعداد يدوي", "No manual configuration required")}</li>
              <li>{t("مصادقة آمنة عبر OAuth", "Secure OAuth based authentication")}</li>
              <li>{isInstagram ? t("الرسائل والتعليقات ستستخدم ويبهوك Meta", "Messages and comments will use the Meta webhook") : isFacebook ? t("رسائل Messenger ستستخدم ويبهوك Meta", "Messenger messages will use the Meta webhook") : t("إعداد تلقائي للويبهوك ورقم الهاتف", "Automatic webhook and phone number configuration")}</li>
            </ul>
            {!isInstagram && !isFacebook ? (
              <>
                <WhatsAppBusinessAppStatus connected={isConnected} />
                <WhatsAppConnectChoice onConnect={(mode) => void openMetaWindow(undefined, mode)} />
              </>
            ) : (
              <button type="button" onClick={() => openMetaWindow()}>
                {isInstagram ? t("ربط Instagram", "Connect Instagram") : t("ربط Facebook", "Connect Facebook")}
              </button>
            )}
          </div>
        </div>
      );
    }

    const summaryTitle = isConnected
      ? t("أصبح كل شيء جاهزًا", "Everything is ready")
      : connectingViaMeta
        ? t("جاري الربط...", "Connecting...")
        : isGoogleMaps
          ? t("بانتظار تفعيل الوصول", "Waiting for access to be activated")
          : isYoutube
            ? t("بانتظار اختيار القناة", "Waiting for the channel to be chosen")
            : isLinkedin
              ? t("بانتظار اختيار الصفحة", "Waiting for the page to be chosen")
              : isSnapchat
                ? t("بانتظار اختيار الحساب الإعلاني", "Waiting for the ad account to be chosen")
                : t("لم يكتمل الربط بعد", "The connection isn't complete yet");
    const summaryText = isConnected
      ? isEmail
        ? t("بعد حفظ بيانات البريد، استخدم رابط الويبهوك لاستقبال الرسائل داخل صندوق المحادثات والرد عليها من المنصة.", "After saving your email details, use the webhook link to receive messages in the inbox and reply to them from the platform.")
        : isGoogleMaps
          ? t("تم حفظ حساب النشاط التجاري والموقع، وستظهر تقييمات خرائط Google داخل صندوق المحادثات.", "The business account and location have been saved, and Google Maps reviews will appear in the inbox.")
        : isYoutube
          ? t("تم حفظ حساب القناة، وستظهر تعليقات فيديوهاتك داخل صندوق المحادثات.", "The channel account has been saved, and your videos' comments will appear in the inbox.")
        : isLinkedin
          ? t("تم حفظ صفحة الشركة، وستظهر تعليقات منشوراتك داخل صندوق المحادثات.", "The Company Page has been saved, and comments on your posts will appear in the inbox.")
        : isSnapchat
          ? t("تم حفظ الحساب الإعلاني، وستظهر نماذج الليدات الجديدة داخل صندوق المحادثات.", "The ad account has been saved, and new lead form submissions will appear in the inbox.")
        : isX
          ? t("بعد حفظ مفاتيح X ستكون القناة جاهزة للمرحلة التالية: تفعيل استقبال الرسائل الخاصة والردود على التغريدات.", "After saving your X keys, the channel will be ready for the next stage: enabling DM receiving and replies to tweets.")
        : isTelegram
          ? t("بعد حفظ Bot Token سيتم التحقق من البوت وتفعيل Webhook تلقائياً، وستظهر المحادثة عند وصول أول رسالة من تيليجرام.", "After saving the Bot Token, the bot will be verified and the webhook activated automatically, and the conversation will appear once the first Telegram message arrives.")
        : isFacebook
          ? t("بعد إكمال ربط Facebook سيتم حفظ الصفحة والصلاحيات، وستظهر القناة في صندوق المحادثات عند استقبال أول رسالة.", "After completing the Facebook connection, the page and permissions will be saved, and the channel will appear in the inbox once the first message arrives.")
        : isInstagram
          ? t("بعد إكمال ربط Instagram سيتم حفظ الحساب والصلاحيات، وستظهر القناة في صندوق المحادثات عند استقبال أول حدث.", "After completing the Instagram connection, the account and permissions will be saved, and the channel will appear in the inbox once the first event arrives.")
        : isTikTok
          ? t("تم حفظ بيانات TikTok.", "The TikTok details have been saved.")
        : isSms
          ? t("تم حفظ بيانات تقنيات. الرد على أي محادثة SMS من المنصة يرسل رسالة فعلية الآن.", "The Taqnyat details have been saved. Replying to any SMS conversation from the platform now sends an actual message.")
        : t("بعد إكمال نافذة Meta سيتم حفظ حافظة الأعمال، حساب واتساب، رقم الهاتف، والصلاحيات في بيانات الربط.", "After completing the Meta window, the business portfolio, WhatsApp account, phone number, and permissions will be saved to the connection data.")
      : connectingViaMeta
        ? t("جاري الربط مع ميتا وسيتم التحديث مباشرة عند اكتمال الربط.", "Connecting with Meta - this will update automatically once the connection completes.")
      : isGoogleMaps
        ? settings.phoneNumber || t("تمت مصادقة Google، لكن لم يكتمل تفعيل قراءة بيانات النشاط التجاري بعد. بعد موافقة Google Business Profile API اضغط ربط Google مرة أخرى لاختيار الحساب والموقع.", "Google authentication succeeded, but reading the business data hasn't been activated yet. Once Google Business Profile API access is approved, click Connect Google again to choose the account and location.")
      : isYoutube
        ? t("اضغط ربط يوتيوب واختر القناة التي تديرها.", "Click Connect YouTube and choose the channel you manage.")
      : isLinkedin
        ? t("اضغط ربط لينكد إن واختر صفحة الشركة التي تديرها.", "Click Connect LinkedIn and choose the Company Page you manage.")
      : isSnapchat
        ? t("اضغط ربط سناب شات واختر الحساب الإعلاني الذي تديره.", "Click Connect Snapchat and choose the ad account you manage.")
      : isTikTok
        ? t("احفظ App Key وApp Secret وAccess Token الخاصة بحسابك.", "Save the App Key, App Secret, and Access Token for your account.")
      : isSms
        ? t("أدخل مفتاح API واسم المرسل من حسابك في تقنيات.", "Enter the API key and the sender name from your Taqnyat account.")
      : t("أكمل الربط أولاً حتى تصبح القناة جاهزة داخل المنصة.", "Finish the connection first to make the channel ready in the platform.");

    return (
      <div className="meta-wizard-panel">
        <div className={`meta-summary-card ${isConnected ? "ready" : "pending"}`}>
          <span>{isConnected ? "✓" : "!"}</span>
          <h3>{summaryTitle}</h3>
              <p>{summaryText}</p>
              {isEmail ? (
                isConnected ? (
                  <div className="summary-list">
                    <b>{oauthEmailStatus?.emailAddress || t("قناة البريد", "Email channel")}</b>
                  </div>
                ) : null
              ) : (
                <div className="summary-list">
                  <b>{settings.businessName || t("حافظة الأعمال", "Business portfolio")}</b>
                  <b>{isYoutube ? settings.youtubeChannelTitle || t("قناة يوتيوب", "YouTube channel") : isLinkedin ? settings.linkedinOrgName || t("صفحة لينكد إن", "LinkedIn page") : isSnapchat ? settings.snapchatOrgName || t("حساب سناب شات الإعلاني", "Snapchat ad account") : settings.wabaName || (isGoogleMaps ? t("موقع Google", "Google location") : isX ? t("حساب X", "X account") : isTikTok ? t("حساب TikTok", "TikTok account") : isSms ? t("قناة SMS", "SMS channel") : isTelegram ? t("بوت Telegram", "Telegram bot") : isFacebook ? t("صفحة Facebook", "Facebook page") : isInstagram ? t("حساب Instagram", "Instagram account") : t("حساب واتساب للأعمال", "WhatsApp Business account"))}</b>
                  <b dir="ltr">{isYoutube ? settings.youtubeChannelId || "YouTube Channel ID" : isLinkedin ? settings.linkedinOrgId || "LinkedIn Organization ID" : isSnapchat ? settings.snapchatAdAccountId || "Snapchat Ad Account ID" : isGoogleMaps ? settings.googleLocationId || "Google Location ID" : isX ? settings.wabaId || "X Account ID" : isTikTok ? settings.appId || "TikTok App Key" : isSms ? settings.phoneNumber || "Sender ID" : isTelegram ? settings.phoneNumber || "Bot ID" : isFacebook ? settings.wabaId || "Facebook Page ID" : isInstagram ? settings.wabaId || "Instagram Account ID" : settings.phoneNumber || t("رقم واتساب", "WhatsApp number")}</b>
                </div>
              )}
        </div>
      </div>
    );
  }

  return (
    <section className="page-stack settings-page">
      <PageHero
        eyebrow={t("الإعدادات والربط", "SETTINGS & CONNECTIONS")}
        title={t("القنوات", "Channels")}
        description={t("اربط حساباتك على وسائل التواصل لإدارة رسائل العملاء من مكان واحد.", "Connect your social accounts to manage customer messages from one place.")}
        chips={[overviewLoaded ? t(`${shownChannels.filter((channel) => !temporarilyLockedChannelIds.has(channel.id) && isChannelConnected(channel.id)).length} قناة متصلة`, `${shownChannels.filter((channel) => !temporarilyLockedChannelIds.has(channel.id) && isChannelConnected(channel.id)).length} connected`) : t("جاري تحميل حالات القنوات", "Loading channel statuses"), t(`${shownChannels.length} قناة متاحة`, `${shownChannels.length} channels`)]}
      />
      <KpiRow items={[
        { tone: "g", label: t("متصلة", "Connected"), value: overviewLoaded ? shownChannels.filter((channel) => !temporarilyLockedChannelIds.has(channel.id) && isChannelConnected(channel.id)).length : "—" },
        { tone: "t", label: t("جاهزة للربط", "Ready to connect"), value: overviewLoaded ? shownChannels.filter((channel) => !temporarilyLockedChannelIds.has(channel.id) && !isChannelConnected(channel.id) && !planLockedChannel(channel.id)).length : "—" },
        { tone: "p", label: t("قريبًا", "Coming soon"), value: shownChannels.filter((channel) => temporarilyLockedChannelIds.has(channel.id)).length },
        { tone: "o", label: t("إجمالي القنوات", "All channels"), value: shownChannels.length }
      ]} />
      <div className="channels-overview">
        {overviewError ? <div className="field-hint" role="alert">{t("تعذر جلب حالات القنوات. لم يتم فصل أي قناة.", "Couldn't load channel statuses. No channel was disconnected.")} <button className="btn soft" type="button" onClick={() => setOverviewRetry((value) => value + 1)}>{t("إعادة المحاولة", "Retry")}</button></div> : null}
        <div className="channels-overview-grid">
          <div className="channel-connect-grid">
            {shownChannels.filter((channel) => !temporarilyLockedChannelIds.has(channel.id)).map((channel) => {
              const lockedKey = planLockedChannel(channel.id);
              if (lockedKey) {
                return (
                  <div className="channel-connect-card locked plan-locked" key={channel.id}>
                    <span className="channel-icon-soon-wrap">
                      <span className={`channel-icon channel-icon-${channel.id}`}>
                        <ChannelIcon id={channel.id} />
                      </span>
                      <span className="channel-icon-soon-lock" aria-hidden="true">🔒</span>
                    </span>
                    <b>{channel.title}</b>
                    <small>{t("باقتك لا تدعم الربط مع المنصة", "Your plan doesn't support this platform")}</small>
                    <button type="button" onClick={() => promptForChannel(lockedKey, channel.title)}>{t("ترقية الباقة", "Upgrade plan")}</button>
                  </div>
                );
              }
              const connected = isChannelConnected(channel.id);
              const unknown = !overviewStatuses[channel.id];
              const checking = channel.id === "gmail" ? !emailStatusLoaded : unknown && !overviewLoaded;
              const handle = connected ? channelHandle(channel.id) : undefined;
              return (
                <div className="channel-connect-card" key={channel.id}>
                  <span className={`channel-icon channel-icon-${channel.id}`}>
                    <ChannelIcon id={channel.id} />
                  </span>
                  <b>{channel.title}</b>
                  {handle ? <span className="channel-connect-handle" dir="ltr">{handle}</span> : <small>{channel.description}</small>}
                  <div className="channel-connect-actions">
                    <button type="button" className={checking ? "checking" : connected ? "connected" : ""} disabled={checking} aria-busy={checking || undefined} onClick={() => connected ? goToChannelSetup(channel.id) : connectChannel(channel.id)}>
                      {checking ? overviewError ? t("تعذر جلب الحالة", "Status unavailable") : t("جاري التحقق…", "Checking…") : connected ? t("متصل — إدارة", "Connected — manage") : t("ربط", "Connect")}
                    </button>
                    {channel.id === "whatsapp" && connected ? (
                      <button type="button" className="channel-diagnose-btn" onClick={() => void runWhatsAppDiagnose()}>{t("فحص الربط", "Check connection")}</button>
                    ) : null}
                    {channel.id === "whatsapp" && connected ? (
                      <button type="button" className="channel-diagnose-btn" onClick={() => setGrowthGuideOpen(true)}>{t("دليل رفع الحد والتوثيق", "Limits & verification guide")}</button>
                    ) : null}
                  </div>
                </div>
              );
            })}

            {shownChannels.filter((channel) => temporarilyLockedChannelIds.has(channel.id)).map((channel) => (
              <div className="channel-connect-card locked" key={channel.id}>
                <span className="channel-icon-soon-wrap">
                  <span className={`channel-icon channel-icon-${channel.id}`}>
                    <ChannelIcon id={channel.id} />
                  </span>
                  <span className="channel-icon-soon-lock" aria-hidden="true">🔒</span>
                </span>
                <b>{channel.title}</b>
                <button type="button" disabled>{t("قريباً", "Coming soon")}</button>
              </div>
            ))}

          </div>
        </div>
      </div>

      {growthGuideOpen ? <WhatsAppGrowthGuide onClose={() => setGrowthGuideOpen(false)} businessId={overviewStatuses.whatsapp?.businessName} wabaId={overviewStatuses.whatsapp?.wabaId} /> : null}

      {diagnose ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setDiagnose(null)}>
          <div className="account-modal form-modal diagnose-modal" role="dialog" aria-modal="true" aria-label={t("فحص ربط واتساب", "WhatsApp connection check")} onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <button className="icon-btn icon-btn-close" type="button" aria-label={t("إغلاق", "Close")} onClick={() => setDiagnose(null)}>×</button>
              <h2>{t("فحص ربط واتساب", "WhatsApp connection check")}</h2>
            </header>
            <div className="account-modal-body diagnose-body">
              {diagnose.loading ? <p>{t("جارٍ سؤال Meta...", "Asking Meta...")}</p> : null}
              {diagnose.error ? <p className="form-error">{diagnose.error}</p> : null}
              {diagnose.result ? (
                <>
                  <ul className="diagnose-list">
                    {diagnose.result.checks.map((check) => (
                      <li key={check.id} className={check.status}>
                        <span aria-hidden="true">{check.status === "ok" ? "✅" : check.status === "warn" ? "⚠️" : "❌"}</span>
                        <div><b>{check.label}</b><small>{check.detail}</small></div>
                      </li>
                    ))}
                  </ul>
                  <p className={diagnose.result.ok ? "diagnose-advice ok" : "diagnose-advice"}>{diagnose.result.advice}</p>
                </>
              ) : null}
            </div>
            <footer className="modal-foot">
              <button className="btn soft" type="button" onClick={() => setDiagnose(null)}>{t("إغلاق", "Close")}</button>
            </footer>
          </div>
        </div>
      ) : null}

      {wizardModalOpen ? (
      <div className="modal-backdrop" role="presentation" onClick={() => setWizardModalOpen(false)}>
      <div className="account-modal channel-setup-modal" role="dialog" aria-modal="true" aria-label={t("إعداد القناة", "Channel setup")} onClick={(event) => event.stopPropagation()}>
      <button className="icon-btn icon-btn-close channel-setup-modal-close" type="button" aria-label={t("إغلاق", "Close")} onClick={() => setWizardModalOpen(false)}>×</button>
      <div id="channel-wizard-anchor" className={`settings-onboarding ${isConnected ? "connected" : ""}`}>
        {!isConnected ? (
          <aside className="meta-wizard-rail settings-rail">
            {(isWebsite || isEmail
              ? [
                  { ...currentWizardSteps[0], target: 1 },
                  { ...currentWizardSteps[3], target: 4 }
                ]
              : [
                  { ...currentWizardSteps[0], target: 1 },
                  { ...currentWizardSteps[2], target: 3 },
                  { ...currentWizardSteps[3], target: 4 }
                ]
            ).map((step, index) => {
              const displayNumber = index + 1;
              const done = wizardStep > step.target;
              const active = wizardStep === step.target;
              return (
                <button className={active ? "active" : done ? "done" : ""} key={step.title} type="button" onClick={() => setWizardStep(step.target)}>
                  <span>{done ? "✓" : displayNumber}</span>
                  <strong>{step.title}</strong>
                  <p>{step.description}</p>
                </button>
              );
            })}
          </aside>
        ) : null}

        <div className="settings-onboarding-main">
          {renderWizardContent()}
          {!isConnected && !isTelegram && !isX && !(isTikTok && wizardStep === 3) ? (
            <div className="settings-onboarding-actions">
              {wizardStep !== 4 && !((isGoogleMaps || isYoutube || isLinkedin || isSnapchat || isWhatsApp || isInstagram || isFacebook) && wizardStep === 3) ? <button className="btn primary" type="button" onClick={() => {
                if (wizardStep === 3 && isGoogleMaps) {
                  connectGoogleMaps();
                  return;
                }
                if (wizardStep === 3 && isYoutube) {
                  connectYoutube();
                  return;
                }
                if (wizardStep === 3 && isLinkedin) {
                  connectLinkedin();
                  return;
                }
                if (wizardStep === 3 && isSnapchat) {
                  connectSnapchat();
                  return;
                }
                setWizardStep((step) => Math.min(4, step + 1));
              }}>
                {wizardStep === 3 ? (isGoogleMaps ? t("ربط Google", "Connect Google") : isYoutube ? t("ربط يوتيوب", "Connect YouTube") : isLinkedin ? t("ربط لينكد إن", "Connect LinkedIn") : isSnapchat ? t("ربط سناب شات", "Connect Snapchat") : t("إدخال البيانات", "Enter details")) : t("التالي", "Next")}
              </button> : null}
            </div>
          ) : null}
        </div>
      </div>

      {showIntegrationData && (
        <form className="settings-form" onSubmit={saveSettings}>
          {isGmail && !isConnected ? (
            <div className="provider-connect-card">
              <span className="provider-connect-icon gmail" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <path d="M3 6.5 12 13l9-6.5" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M3 6.2A1.2 1.2 0 0 1 4.2 5h15.6A1.2 1.2 0 0 1 21 6.2v11.6a1.2 1.2 0 0 1-1.2 1.2H4.2A1.2 1.2 0 0 1 3 17.8Z" fill="none" stroke="#fff" strokeWidth="1.8" />
                </svg>
              </span>
              <div className="provider-connect-copy">
                <h3>{t("ربط Gmail مباشرة", "Connect Gmail directly")}</h3>
                <p>{t("اربط حساب Gmail عبر OAuth لإرسال واستقبال الرسائل تلقائياً بدون إعداد Webhook يدوي.", "Connect a Gmail account via OAuth to send and receive messages automatically, without any manual webhook setup.")}</p>
              </div>
              <button type="button" className="btn primary" onClick={connectGmail}>
                {t("ربط جيميل", "Connect Gmail")}
              </button>
            </div>
          ) : null}
          {isWebsite ? (
            <div className="telegram-help-card">
              <div>
                <h3>{t("كود تضمين ودجت الدردشة", "Chat widget embed code")}</h3>
                <p>{t("الصق الكود قبل إغلاق وسم </body> في موقعك.", "Paste this code right before the closing </body> tag on your site.")}</p>
              </div>
              <div className="copy-row">
                <span>{`<script src="${publicAppUrl}/widget.js" data-site-key="${settings.verifyToken}" async></script>`}</span>
                <button
                  type="button"
                  onClick={() => copyValue("website-embed", `<script src="${publicAppUrl}/widget.js" data-site-key="${settings.verifyToken}" async></script>`)}
                >
                  {copied === "website-embed" ? t("تم النسخ", "Copied") : t("نسخ الكود", "Copy code")}
                </button>
              </div>
            </div>
          ) : null}
          {!(isGmail && !isConnected) ? (
          <div className="settings-form-head">
            <div>
              <h2>{isWebsite ? t("أداة محادثة الموقع", "Website widget") : isGoogleMaps ? t("ربط نشاط جوجل التجاري", "Connect Google Business") : isYoutube ? t("ربط قناة يوتيوب", "Connect YouTube channel") : isLinkedin ? t("ربط صفحة لينكد إن", "Connect LinkedIn page") : isSnapchat ? t("ربط حساب سناب شات", "Connect Snapchat account") : isWhatsApp ? t("ربط واتساب", "Connect WhatsApp") : isZapier ? t("ربط Zapier لاستقبال العملاء", "Connect Zapier lead intake") : hideManualEmailSetup ? t("حساب البريد المرتبط", "Connected email account") : isX ? t("بيانات الحساب", "Account details") : t("بيانات الربط والويب هوك", "Connection and webhook details")}</h2>
              <p>{isWebsite ? t("مفتاح الموقع أدناه فريد لحسابك ومُضمّن تلقائياً بكود التضمين بالأعلى.", "The site key below is unique to your account and is already embedded in the code above.") : hideManualEmailSetup ? t("الحساب متصل عبر OAuth ويعمل تلقائيًا بدون إعدادات إضافية. اضغط مسح بيانات الربط لفصل الحساب.", "The account is connected via OAuth and works automatically without extra settings. Click Clear Connection Data to disconnect it.") : isEmail ? t("هذه البيانات تحفظ قناة البريد الإلكتروني وتستخدم في استقبال الرسائل عبر Webhook.", "This data saves the email channel and is used to receive messages via webhook.") : isGoogleMaps ? t("لا تحتاج إدخال حقول هنا. اضغط ربط Google واختر حساب النشاط التجاري، وسيتم حفظ بيانات الربط تلقائياً بعد الموافقة.", "You don't need to fill in any fields here. Click Connect Google and choose the business account, and the connection data will be saved automatically after approval.") : isYoutube ? t("لا تحتاج إدخال حقول هنا. اضغط ربط يوتيوب واختر القناة، وسيتم حفظ بيانات الربط تلقائياً بعد الموافقة.", "You don't need to fill in any fields here. Click Connect YouTube and choose the channel, and the connection data will be saved automatically after approval.") : isLinkedin ? t("لا تحتاج إدخال حقول هنا. اضغط ربط لينكد إن واختر الصفحة، وسيتم حفظ بيانات الربط تلقائياً بعد الموافقة.", "You don't need to fill in any fields here. Click Connect LinkedIn and choose the page, and the connection data will be saved automatically after approval.") : isSnapchat ? t("لا تحتاج إدخال حقول هنا. اضغط ربط سناب شات واختر الحساب الإعلاني، وسيتم حفظ بيانات الربط تلقائياً بعد الموافقة.", "You don't need to fill in any fields here. Click Connect Snapchat and choose the ad account, and the connection data will be saved automatically after approval.") : isX ? t("بيانات حسابك المرتبط تظهر هنا تلقائيًا بعد الضغط على ربط X بالأعلى.", "Your connected account details appear here automatically after clicking Connect X above.") : isTikTok ? t("احفظ بيانات تطبيق TikTok الآن؛ الإرسال والاستقبال الفعلي يبدأ بعد موافقة TikTok على صلاحية Business Messaging.", "Save the TikTok app details now; actual sending and receiving starts once TikTok approves Business Messaging access.") : isSms ? t("بيانات تقنيات لإرسال رسائل SMS للعملاء. استقبال الردود قيد التجهيز.", "Taqnyat details for sending SMS messages to customers. Receiving replies is still being built.") : isTelegram ? t("هذه البيانات تحفظ ربط Telegram وتفعّل الويبهوك تلقائياً لاستقبال الرسائل داخل المنصة.", "This data saves the Telegram connection and activates the webhook automatically to receive messages in the platform.") : isFacebook ? t("هذه البيانات تحفظ صفحة Facebook وتستخدم في استقبال وإرسال رسائل Messenger داخل المنصة.", "This data saves the Facebook page and is used to send and receive Messenger messages in the platform.") : isInstagram ? t("هذه البيانات تحفظ ربط Instagram وتستخدم في استقبال الرسائل والتعليقات داخل المنصة.", "This data saves the Instagram connection and is used to receive messages and comments in the platform.") : t("اربط حساب واتساب من نافذة Meta. سيتم حفظ بيانات الحساب والرقم تلقائياً بعد اكتمال الربط.", "Connect a WhatsApp account from the Meta window. The account and number details will be saved automatically once the connection is complete.")}</p>
            </div>
            {!isWebsite ? <button className="soft-action" disabled={saving || loading} type="button" onClick={resetIntegrationData}>
              {t("مسح بيانات الربط", "Clear connection data")}
            </button> : null}
            {!isGoogleMaps && !isYoutube && !isLinkedin && !isSnapchat && !isWhatsApp && !isX && !isWebsite && !(hideManualEmailSetup) ? <button className="primary-action" disabled={saving || loading} type="submit">
              {saving ? t("جاري الحفظ...", "Saving...") : t("حفظ الإعدادات", "Save settings")}
            </button> : null}
            {isWhatsApp ? <button className="primary-action" disabled={saving || loading} type="button" onClick={async () => { setSaving(true); await persistSettings(); setSaving(false); }}>
              {saving ? t("جاري التحقق...", "Checking...") : t("تحقق من الحالة", "Check status")}
            </button> : null}
            {isX && isConnected ? <button className="primary-action" disabled={checkingXRealtime} type="button" onClick={checkXRealtimeStatus}>
              {checkingXRealtime ? t("جاري التحقق...", "Checking...") : t("تحقق من الاستقبال اللحظي", "Check realtime delivery")}
            </button> : null}
            {isX && isConnected ? <button className="primary-action" disabled={xChatBusy} type="button" onClick={xChatEnabled ? syncXChatNow : enableXChat}>
              {xChatBusy ? t("جاري التنفيذ...", "Working...") : xChatEnabled ? t("مزامنة المشفّرة الآن", "Sync encrypted now") : t("تفعيل الرسائل المشفّرة", "Enable encrypted messages")}
            </button> : null}
          </div>
          ) : null}

          {hideManualEmailSetup ? (
            <div className="settings-fields">
              <label>
                {t("حساب Gmail", "Gmail account")}
                <input dir="ltr" value={oauthEmailStatus?.emailAddress || ""} readOnly />
              </label>
              <label>
                {t("حالة الربط", "Connection status")}
                <div className="connection-status-box connected">
                  <b>{statusLabel("connected", t)}</b>
                  <span>{t("تم ربط Gmail بنجاح، ويعمل الإرسال والاستقبال تلقائيًا.", "Gmail is connected, and sending/receiving works automatically.")}</span>
                </div>
              </label>
            </div>
          ) : null}

          {!isGoogleMaps && !isYoutube && !isLinkedin && !isSnapchat && !isWebsite && !isGmail ? <div className="settings-fields">
            {!isWhatsApp && !isX && !isTelegram && !isEmail && !isTikTok ? <label>
              {t("اسم النشاط التجاري", "Business name")}
              <input value={settings.businessName} onChange={(event) => updateField("businessName", event.target.value)} />
            </label> : null}
            <label>
              {isZapier ? t("اسم تدفق العملاء", "Lead flow name") : isEmail ? t("اسم قناة البريد", "Email channel name") : isX ? t("اسم حساب X", "X account name") : isTikTok ? t("اسم حساب TikTok", "TikTok account name") : isSms ? t("اسم قناة SMS", "SMS channel name") : isTelegram ? t("اسم بوت Telegram", "Telegram bot name") : isFacebook ? t("اسم صفحة Facebook", "Facebook page name") : isInstagram ? t("اسم حساب Instagram", "Instagram account name") : t("حساب واتساب للأعمال", "WhatsApp Business account")}
              <input value={settings.wabaName} onChange={(event) => updateField("wabaName", event.target.value)} readOnly={isWhatsApp || isX} placeholder={isWhatsApp ? t("يظهر بعد اكتمال الربط من Meta", "Appears once the connection with Meta is complete") : isX ? t("يظهر بعد اكتمال الربط بـX", "Appears once the connection with X is complete") : undefined} />
            </label>
            {!isInstagram && !isFacebook && !isTelegram && !isX && !isEmail && !isTikTok && !isSms ? <label>
              {t("رقم واتساب", "WhatsApp number")}
              <input dir="ltr" value={settings.phoneNumber} onChange={(event) => updateField("phoneNumber", event.target.value)} readOnly={isWhatsApp} placeholder={t("يظهر بعد اكتمال الربط من Meta", "Appears once the connection with Meta is complete")} />
            </label> : null}
            {isWhatsApp && settings.status === "connected" ? <div className="wa-card-grid"><WhatsAppDisplayName onVerifiedName={(name) => updateField("wabaName", name)} /><BusinessVerificationCard /><WhatsAppPaymentCard /></div> : null}
            <label>
              {t("حالة الربط", "Connection status")}
              <div className={`connection-status-box ${settings.status}`}>
                <b>{statusLabel(settings.status, t)}</b>
                <span>
                  {settings.status === "connected"
                    ? isEmail
                      ? t("تم حفظ البريد ورابط الويبهوك.", "The email and webhook link have been saved.")
                    : isX
                      ? t("تم ربط حساب X بنجاح. الاستقبال اللحظي الكامل للرسائل يعتمد على صلاحيات API الممنوحة لحسابك.", "The X account is connected. Full real-time message delivery depends on the API access granted to your account.")
                      : isTikTok
                      ? t("تم حفظ بيانات TikTok.", "The TikTok details have been saved.")
                      : isSms
                      ? t("تم حفظ بيانات تقنيات. الرد على أي محادثة SMS يرسل رسالة فعلية.", "The Taqnyat details have been saved. Replying to any SMS conversation sends an actual message.")
                      : isGoogleMaps
                        ? t("تم حفظ حساب خرائط Google والموقع.", "The Google Maps account and location have been saved.")
                      : isFacebook
                      ? t("تم التحقق من صفحة Facebook والربط جاهز.", "The Facebook page has been verified and the connection is ready.")
                      : isTelegram
                      ? t("تم التحقق من Bot Token وتفعيل Webhook.", "The Bot Token has been verified and the webhook activated.")
                      : t("تم التحقق من بيانات Meta والربط جاهز.", "The Meta details have been verified and the connection is ready.")
                    : t("احفظ الإعدادات بعد تعبئة البيانات وسيتم التحقق تلقائيًا.", "Save the settings after filling in the data, and it will be verified automatically.")}
                </span>
              </div>
            </label>
            {isEmail ? (
              <>
                <label>
                  {isZapier ? t("معرّف مصدر افتراضي", "Default source identifier") : t("بريد الإرسال", "Sending email address")}
                  <input dir="ltr" type={isZapier ? "text" : "email"} value={settings.phoneNumber} onChange={(event) => updateField("phoneNumber", event.target.value)} placeholder={isZapier ? "zapier@lead.source" : "support@example.com"} />
                </label>
                <label>
                  Secret Token
                  <input dir="ltr" value={settings.verifyToken} onChange={(event) => updateField("verifyToken", event.target.value)} placeholder="audiencew_email_secret" />
                </label>
              </>
            ) : isTelegram ? (
              <>
                <label>
                  Bot Token
                  <input dir="ltr" value={settings.accessToken} onChange={(event) => updateField("accessToken", event.target.value)} placeholder="123456:ABC..." />
                </label>
                <label>
                  {t("Secret Token اختياري", "Secret Token (optional)")}
                  <input dir="ltr" value={settings.verifyToken} onChange={(event) => updateField("verifyToken", event.target.value)} placeholder="audiencew_telegram_secret" />
                </label>
              </>
            ) : isGoogleMaps ? (
              <>
                <label>
                  Google Client ID
                  <input dir="ltr" value={settings.appId} onChange={(event) => updateField("appId", event.target.value)} placeholder="Google OAuth Client ID" />
                </label>
                <label>
                  Google Client Secret
                  <input dir="ltr" value={settings.configId} onChange={(event) => updateField("configId", event.target.value)} placeholder="Google OAuth Client Secret" />
                </label>
                <label>
                  Google Account ID
                  <input dir="ltr" value={settings.googleAccountId} onChange={(event) => updateField("googleAccountId", event.target.value)} placeholder="accounts/..." />
                </label>
                <label>
                  Google Location ID
                  <input dir="ltr" value={settings.googleLocationId} onChange={(event) => updateField("googleLocationId", event.target.value)} placeholder="locations/..." />
                </label>
                <label>
                  Refresh Token
                  <input dir="ltr" value={settings.googleRefreshToken} onChange={(event) => updateField("googleRefreshToken", event.target.value)} placeholder={t("يتم حفظه تلقائياً بعد الربط", "Saved automatically after connecting")} />
                </label>
              </>
            ) : isSms ? (
              <>
                <label>
                  {t("مفتاح API (Bearer Token)", "API key (Bearer token)")}
                  <input dir="ltr" type="password" autoComplete="off" value={settings.accessToken} onChange={(event) => updateField("accessToken", event.target.value)} placeholder={t("من تقنيات: المطورون ثم التطبيقات ثم SMS", "From Taqnyat: Developer > Applications > SMS")} />
                </label>
                <label>
                  {t("اسم المرسل", "Sender name")}
                  <input dir="ltr" value={settings.phoneNumber} onChange={(event) => updateField("phoneNumber", event.target.value)} placeholder={t("اسم أو رقم المرسل المعتمد", "Approved sender name or number")} />
                </label>
              </>
            ) : null}
          </div> : null}

          {isGoogleMaps ? (
            <div className="x-connect-card">
              <div>
                <h3>{t("بيانات النشاط التجاري", "Business details")}</h3>
                <p>{settings.phoneNumber || t("بعد إكمال الربط ستظهر هنا بيانات النشاط التجاري والموقع المرتبط.", "Once the connection is complete, the business and location details will appear here.")}</p>
              </div>
              <button className="soft-action" disabled={saving || loading || settings.status !== "connected"} type="button" onClick={syncGoogleReviews}>
                {t("مزامنة التقييمات", "Sync reviews")}
              </button>
            </div>
          ) : null}

          {saveFeedback && <p className={`settings-save-feedback ${saveFeedback.type}`}>{saveFeedback.text}</p>}

          {telegramBotLink ? (
            <div className="telegram-link-card">
              <div>
                <h3>{t("رابط تيليجرام للعملاء", "Telegram link for customers")}</h3>
                <p>{t("هذا هو الرابط الذي ترسله للعملاء. أي عميل يفتحه ويرسل للبوت ستظهر محادثته داخل المنصة.", "This is the link you send to customers. Any customer who opens it and messages the bot will have their conversation appear in the platform.")}</p>
              </div>
              <div className="copy-row">
                <span>{telegramBotLink}</span>
                <button type="button" onClick={() => copyValue("telegram-link", telegramBotLink)}>
                  {copied === "telegram-link" ? t("تم النسخ", "Copied") : t("نسخ الرابط", "Copy link")}
                </button>
              </div>
              <small>{t("للتجربة: افتح الرابط، اضغط Start أو أرسل /start، ثم ارجع لصفحة المحادثات.", "To test: open the link, press Start or send /start, then go back to the conversations page.")}</small>
            </div>
          ) : null}

          {isWhatsApp && settings.status === "connected" && numberRegistration && numberRegistration.status !== "registered" && numberRegistration.status !== "unknown" ? (
            <div className="whatsapp-registration" role="alert">
              <div>
                <h4>{t("الرقم لم يكتمل تسجيله لدى Meta", "The number is not registered with Meta yet")}</h4>
                <p>{numberRegistration.message}</p>
              </div>
              <div className="business-profile-actions">
                <button className="primary-action" type="button" disabled={retryingRegistration} onClick={() => void retryNumberRegistration()}>
                  {retryingRegistration ? t("جاري المحاولة...", "Trying...") : t("إعادة محاولة التسجيل", "Retry registration")}
                </button>
                <button className="soft-action" type="button" onClick={() => setRegistrationNeeded(true)}>{t("إدخال رمز التحقق يدويًا", "Enter the PIN manually")}</button>
              </div>
            </div>
          ) : null}

          {isWhatsApp && settings.status === "connected" ? <div className="business-profile-card">
            <div>
              <h3>{t("الملف التجاري لواتساب", "WhatsApp business profile")}</h3>
              <p>{t("هذه البيانات تظهر لعملائك داخل واتساب عند فتح محادثة معك: الصورة، النبذة، العنوان، والتواصل.", "This is what your customers see inside WhatsApp when they open a conversation with you: photo, about, address, and contact details.")}</p>
            </div>

            <div className="business-profile-picture-row">
              <label>{t("الصورة الشخصية", "Profile picture")}</label>
              <div className="business-profile-picture-field">
                {businessProfilePictureUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={businessProfilePictureUrl} alt="" className="business-profile-picture-preview" />
                ) : (
                  <span className="business-profile-picture-placeholder" aria-hidden="true">AW</span>
                )}
                <label className="soft-action business-profile-picture-upload">
                  {t("تغيير الصورة", "Change profile picture")}
                  <input type="file" accept="image/*" onChange={handleBusinessProfilePictureChange} hidden />
                </label>
              </div>
            </div>

            <div className="business-profile-grid">
              <label>
                {t("رقم الهاتف", "Phone number")}
                <input dir="ltr" value={settings.phoneNumber} readOnly placeholder={t("يظهر بعد اكتمال الربط من Meta", "Appears once the connection with Meta is complete")} />
              </label>
              <label>
                {t("نبذة", "About")}
                <input value={businessProfile.about} maxLength={139} onChange={(event) => setBusinessProfile((current) => ({ ...current, about: event.target.value }))} />
              </label>
              <label>
                {t("عنوان النشاط", "Business address")}
                <input value={businessProfile.address} onChange={(event) => setBusinessProfile((current) => ({ ...current, address: event.target.value }))} />
              </label>
              <label>
                {t("وصف النشاط", "Business description")}
                <input value={businessProfile.description} onChange={(event) => setBusinessProfile((current) => ({ ...current, description: event.target.value }))} />
              </label>
              <label>
                {t("بريد التواصل التجاري", "Email for business contact")}
                <input dir="ltr" type="email" value={businessProfile.email} onChange={(event) => setBusinessProfile((current) => ({ ...current, email: event.target.value }))} />
              </label>
              <label>
                {t("مجال النشاط", "Business industry")}
                <CustomSelect value={businessProfile.vertical} onChange={(value) => setBusinessProfile((current) => ({ ...current, vertical: value }))} options={[{ value: "", label: t("اختر المجال", "Choose an industry") }, ...businessVerticalOptions.map((option) => ({ value: option.value, label: t(option.ar, option.en) }))]} />
              </label>
              <label>
                {t("موقع النشاط 1", "Business website 1")}
                <input dir="ltr" value={businessProfile.website1} onChange={(event) => setBusinessProfile((current) => ({ ...current, website1: event.target.value }))} placeholder="https://example.com" />
              </label>
              <label>
                {t("موقع النشاط 2", "Business website 2")}
                <input dir="ltr" value={businessProfile.website2} onChange={(event) => setBusinessProfile((current) => ({ ...current, website2: event.target.value }))} placeholder="https://example.com" />
              </label>
            </div>

            <div className="business-profile-actions">
              <button className="primary-action" disabled={businessProfileSaving || businessProfileLoading} type="button" onClick={saveBusinessProfile}>
                {businessProfileSaving ? t("جاري الحفظ...", "Saving...") : t("حفظ الملف التجاري", "Save business profile")}
              </button>
              <button className="soft-action" disabled={businessProfileLoading || businessProfileSaving} type="button" onClick={loadBusinessProfile}>
                {businessProfileLoading ? t("جاري التحديث...", "Refreshing...") : t("تحديث من Meta", "Refresh from Meta")}
              </button>
              <button className="soft-action" type="button" aria-expanded={registrationNeeded} onClick={() => setRegistrationNeeded((current) => !current)}>
                {registrationNeeded ? t("إخفاء تسجيل الرقم", "Hide number registration") : t("تسجيل الرقم لدى Meta", "Register number with Meta")}
              </button>
            </div>
            {businessProfileFeedback && <p className={`meta-test-feedback ${businessProfileFeedback.type}`}>{businessProfileFeedback.text}</p>}
            {registrationNeeded ? (
              <form className="whatsapp-registration" onSubmit={registerWhatsAppPhone}>
                <div>
                  <h4>{t("إكمال تسجيل رقم واتساب", "Complete WhatsApp number registration")}</h4>
                  <p>{t("إذا كانت هذه أول مرة تسجل فيها الرقم، اختر رمز حماية من 6 أرقام واحتفظ به. إن كان للرقم رمز تحقق بخطوتين سابق، أدخله هنا. هذا ليس رمز SMS. انتظر بضع دقائق إذا طلبت Meta ذلك قبل المحاولة مجددًا.", "If this is the first registration, choose and keep a 6-digit security PIN. If this number already has a two-step verification PIN, enter the existing one. This is not an SMS code. Wait a few minutes before retrying if Meta asks you to.")}</p>
                </div>
                <label>
                  {t("رمز التحقق بخطوتين", "Two-step verification PIN")}
                  <input dir="ltr" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" maxLength={6} value={registrationPin} onChange={(event) => setRegistrationPin(event.target.value.replace(/\D/g, ""))} required />
                </label>
                <button className="primary-action" type="submit" disabled={registeringPhone || registrationPin.length !== 6}>
                  {registeringPhone ? t("جاري تسجيل الرقم...", "Registering number...") : t("تسجيل الرقم لدى Meta", "Register number with Meta")}
                </button>
              </form>
            ) : null}
          </div> : null}

          {!isInstagram && !isFacebook && !isTelegram && !isX && !isGoogleMaps && !isYoutube && !isLinkedin && !isSnapchat && !isEmail && !isWebsite && !isTikTok && !isSms && settings.status === "connected" ? <div className="meta-test-card">
            <div>
              <h3>{t("تجربة رقم التست", "Test number trial")}</h3>
              <p>{t("أضف رقمك في قائمة أرقام الاختبار داخل Meta، ثم أرسل رسالة للتأكد من الإرسال والاستقبال.", "Add your number to the test number list in Meta, then send a message to confirm sending and receiving work.")}</p>
              <p className="meta-test-warning">
                {testTemplates.length
                  ? t("ℹ️ الإرسال هنا يستخدم قالبًا معتمدًا، فيقدر يبدأ محادثة حتى لو الرقم المستلم ما راسلك قبل (بخلاف الرسائل النصية الحرة اللي تحتاج تواصل سابق خلال 24 ساعة).", "ℹ️ Sending here uses an approved template, so it can start a conversation even if the recipient hasn't messaged you before (unlike free-form text, which needs prior contact within 24 hours).")
                  : t("⚠️ ما فيه قوالب معتمدة على حسابك بعد، فالإرسال هنا نص حر — واتساب لا يسلّمه إلا لأرقام راسلت رقم الأعمال أولاً خلال آخر 24 ساعة. أنشئ قالبًا من صفحة القوالب وانتظر اعتماده لإرسال أوثق.", "⚠️ Your account has no approved templates yet, so this sends free-form text — WhatsApp only delivers it to numbers that messaged your business number first within the last 24 hours. Create a template on the Templates page and wait for approval for a more reliable send.")}
              </p>
            </div>
            <div className="meta-test-grid">
              <label>
                {t("رقم المستلم", "Recipient number")}
                <input
                  dir="ltr"
                  inputMode="tel"
                  placeholder="9665xxxxxxxx"
                  value={testRecipient}
                  onChange={(event) => setTestRecipient(event.target.value)}
                />
              </label>
              <label>
                {testTemplates.length ? t("القالب", "Template") : t("نص الرسالة", "Message text")}
                {testTemplates.length ? (
                  <CustomSelect value={testTemplateName} onChange={setTestTemplateName} options={testTemplates.map((template) => ({ value: template.name, label: template.name }))} />
                ) : (
                  <textarea value={testMessage} onChange={(event) => setTestMessage(event.target.value)} />
                )}
              </label>
            </div>
            <div className="meta-test-actions">
              <button className="primary-action" disabled={testSending || !testRecipient.trim() || (testTemplates.length ? !testTemplateName.trim() : !testMessage.trim())} type="button" onClick={sendTestMessage}>
                {testSending ? t("جاري الإرسال...", "Sending...") : t("إرسال رسالة اختبار", "Send test message")}
              </button>
              <small>{t("الاستقبال يحتاج أن يكون الويبهوك مفعّلًا على رابط الاستضافة.", "Receiving requires the webhook to be active on your hosting URL.")}</small>
            </div>
            {testFeedback && <p className={`meta-test-feedback ${testFeedback.type}`}>{testFeedback.text}</p>}
          </div> : null}

          {!isGoogleMaps && !isYoutube && !isLinkedin && !isSnapchat && !isWebsite && !isInstagram && !isFacebook && !isWhatsApp && !isX && !isGmail && !isTikTok ? <div className="webhook-card">
            <div>
              <h3>{t("إعدادات الويب هوك", "Webhook settings")} — {isZapier ? "Zapier" : isEmail ? (isGmail ? t(channelNames.gmail.ar, channelNames.gmail.en) : t(channelNames.email.ar, channelNames.email.en)) : isTikTok ? t(channelNames.tiktok.ar, channelNames.tiktok.en) : isSms ? t(channelNames.sms.ar, channelNames.sms.en) : isX ? t(channelNames.x.ar, channelNames.x.en) : isTelegram ? t(channelNames.telegram.ar, channelNames.telegram.en) : isFacebook ? t(channelNames.facebook.ar, channelNames.facebook.en) : isInstagram ? t(channelNames.instagram.ar, channelNames.instagram.en) : t(channelNames.whatsapp.ar, channelNames.whatsapp.en)}</h3>
              <p>{isEmail ? t("انسخ هذا الرابط مع Secret Token وضعه في Zapier أو Make أو مزود البريد لإرسال الرسائل الواردة إلى المنصة.", "Copy this link along with the Secret Token and add it to Zapier, Make, or your email provider to send inbound messages to the platform.") : isGoogleMaps ? t("هذا الرابط يستخدمه النظام لمزامنة تقييمات Google عند الطلب أو بشكل دوري داخل المنصة.", "The system uses this link to sync Google reviews on demand or periodically within the platform.") : isX ? t("استخدم هذا الرابط كـ Webhook URL في X عند توفر Account Activity API. Webhook Secret يحمي الطلبات.", "Use this link as the Webhook URL in X when the Account Activity API is available. The Webhook Secret protects the requests.") : isTelegram ? t("سيتم تفعيل هذا الرابط تلقائياً في Telegram عند حفظ Bot Token. Secret Token يحمي الويبهوك من الطلبات غير المعروفة.", "This link will be activated automatically in Telegram once you save the Bot Token. The Secret Token protects the webhook from unknown requests.") : isFacebook ? t("انسخ رابط الويبهوك و Verify Token وضعها في إعدادات تطبيق Meta لاستقبال رسائل Facebook Messenger.", "Copy the webhook link and Verify Token and add them to your Meta app settings to receive Facebook Messenger messages.") : isInstagram ? t("انسخ رابط الويبهوك و Verify Token وضعها في إعدادات تطبيق Meta لاستقبال رسائل وتعليقات Instagram.", "Copy the webhook link and Verify Token and add them to your Meta app settings to receive Instagram messages and comments.") : isTikTok ? t("انسخ رابط الويبهوك و Verify Token وضعها في إعدادات تطبيق TikTok لاستقبال رسائل وتعليقات TikTok بعد موافقة Business Messaging.", "Copy the webhook link and Verify Token and add them to your TikTok app settings to receive TikTok messages and comments once Business Messaging is approved.") : isSms ? t("انسخ رابط الويبهوك و Verify Token وضعها في إعدادات تقنيات لاستقبال ردود العملاء عبر SMS.", "Copy the webhook link and Verify Token and add them to your Taqnyat settings to receive customer replies via SMS.") : t("انسخ رابط الويبهوك و Verify Token وضعها في إعدادات تطبيق Meta لاستقبال رسائل WhatsApp.", "Copy the webhook link and Verify Token and add them to your Meta app settings to receive WhatsApp messages.")}</p>
            </div>
            <div className="webhook-field">
              <span className="webhook-field-label">{t("رابط الويبهوك", "Webhook link")}</span>
              <div className="copy-row">
                <span>{webhookUrl}</span>
                <button type="button" onClick={() => copyValue("webhook", webhookUrl)}>
                  {copied === "webhook" ? t("تم النسخ", "Copied") : t("نسخ الرابط", "Copy link")}
                </button>
              </div>
            </div>
            <div className="webhook-field">
              <span className="webhook-field-label">{isTelegram || isX || isEmail ? "Secret Token" : "Verify Token"}</span>
              <div className="copy-row">
                <button type="button" className="webhook-token-value" onClick={() => setShowWebhookToken((current) => !current)} title={showWebhookToken ? t("اضغط للإخفاء", "Click to hide") : t("اضغط للإظهار", "Click to show")}>
                  {showWebhookToken ? settings.verifyToken : "•".repeat(Math.min(settings.verifyToken.length || 24, 32))}
                </button>
                <button type="button" onClick={() => copyValue("token", settings.verifyToken)}>
                  {copied === "token" ? t("تم النسخ", "Copied") : isTelegram || isX || isEmail ? t("نسخ Secret Token", "Copy Secret Token") : t("نسخ التوكن", "Copy token")}
                </button>
              </div>
              <button type="button" className="webhook-token-regenerate" disabled={saving} onClick={regenerateWebhookToken}>
                <svg viewBox="0 0 24 24" aria-hidden="true" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12a9 9 0 0 1 15.4-6.36L21 8M3 12a9 9 0 0 0 15.4 6.36L21 16M21 8V3M21 8h-5M21 16v5M21 16h-5" />
                </svg>
                {t("استبدال التوكن", "Regenerate token")}
              </button>
            </div>
          </div> : null}
        </form>
      )}
      </div>
      </div>
      ) : null}
    </section>
  );
}
