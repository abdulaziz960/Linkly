"use client";

import { formatNumber } from "../../lib/format";
import { WorkspacesContext, type WorkspacesContextValue } from "./workspaces/WorkspacesContext";
import type { WorkspaceAssignee, WorkspaceState } from "../../lib/workspaces/types";
import HtmlLangSync from "../HtmlLangSync";
import DialogHost from "../components/DialogHost";
import { confirmDialog, notify } from "../../lib/ui-dialogs";
import { useConversationDrafts } from "./components/chat-experience";
import type { HeldAttachments } from "../../lib/chat-ui";
import { mergeInbox, RECENT_MESSAGES, withThread, type InboxDelta } from "../../lib/conversation-window";
import { chatAttachmentTooLargeMessage } from "../../lib/chat-attachment-limits";
import { attachmentFormData, dataUrlToBlob, postWithUploadProgress } from "./attachment-upload";
import { FormEvent, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import DashboardSidebar from "./components/DashboardSidebar";
import MobileTopbar from "./components/MobileTopbar";
import PwaInstallCoachmark from "./components/PwaInstallCoachmark";
import DashboardTopActions from "./components/DashboardTopActions";
import { DataLoadingProvider } from "./data-loading-context";
import CompanyNameField from "./components/CompanyNameField";
import { navItemLabelsEn, viewTitles } from "./data/navigation";
import { DELETED_MESSAGE_TEXT, LanguageProvider } from "./i18n";
import { PlanAccessProvider } from "./plan-access-context";
import type { PlanAccessData } from "../../lib/plan-access";
import type {
  AutomationRule,
  Campaign,
  ChatPanel,
  Conversation,
  ConversationChannel,
  ConversationChannelFilter,
  ConversationFilter,
  Customer,
  DashboardUser,
  Employee,
  IntegrationSettings,
  Message,
  MessageAttachment,
  MessageTemplate,
  QuickReply,
  Tag,
  Team,
  ViewKey,
  WorkSchedule
} from "./types";
import DashboardViewRouter from "./views/DashboardViewRouter";
import InboxView from "./views/InboxView";
import { allViewKeys, computeAllowedViews, canSeeAllConversations as sharedCanSeeAllConversations } from "../../lib/permissions";
import { formatDateTime } from "../../lib/time";
import { billingLabel } from "../../lib/billing-labels";
import { planDisplayName } from "../../lib/plan-features";
import { playNewMessageChime } from "./notification-sound";
import { requestNotificationPermissionOnce, showNewMessageNotification } from "./notification-browser";
import TrialCountdownBanner from "./TrialCountdownBanner";
import WhatsAppPaymentBanner from "./WhatsAppPaymentBanner";
import RenewalBanner from "./RenewalBanner";
import { firstChar } from "../../lib/first-char";

type DashboardSubscription = {
  companyName: string;
  plan: string;
  status: string;
  billingCycle: string;
  renewalAt: string;
  cancelledAt?: string;
  autoRenewEnabled?: number;
  autoRenewFailCount?: number;
} | null;

type DashboardInvoice = {
  id: string;
  amount: number;
  status: string;
  source: "اشتراك" | "شحن رسائل حملات" | "مساحة تخزين";
  moyasarId: string;
  createdAt: string;
  completedAt: string;
};

type DashboardClientProps = {
  initialUser: DashboardUser;
  subscription: DashboardSubscription;
  invoices: DashboardInvoice[];
  campaignBalance: number;
  planAccess: PlanAccessData;
  /** Multi-project accounts only (null when the feature is off for this account). */
  workspaces?: WorkspaceState | null;
  /** The account is not on the feature: the sidebar shows a locked "add a project" entry. */
  workspacesLocked?: boolean;
};

function getNameInitial(name: string) {
  return firstChar(name.trim()) || "ع";
}

function statusLabel(status: string, t: (ar: string, en: string) => string) {
  if (status === "متصل") return t("متصل", "Online");
  if (status === "مشغول") return t("مشغول", "Busy");
  return t("غير متصل", "Offline");
}

/** How long one attachment may take to reach the customer before the card offers another try. */
const ATTACHMENT_SEND_TIMEOUT_MS = 300_000;

async function readApiError(response: Response, language: "ar" | "en" = "ar") {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  return payload?.error || (language === "en" ? "Could not complete the operation" : "تعذر تنفيذ العملية");
}

function getAllowedViews(user: DashboardUser, employee?: Employee): ViewKey[] {
  return computeAllowedViews(user.role, employee?.permissions ?? "");
}

function canSeeAllConversations(user: DashboardUser, employee?: Employee) {
  return sharedCanSeeAllConversations(user.role, employee);
}

function isApprovedTemplate(template: MessageTemplate) {
  return template.status === "معتمد";
}

const emptyConversation: Conversation = {
  id: "",
  customerId: "",
  channel: "whatsapp",
  customer: "لا توجد محادثة",
  phone: "",
  initial: "-",
  lastMessage: "",
  status: "closed",
  assignee: "بدون موظف",
  tags: [],
  messages: []
};

const CONVERSATIONS_CACHE_KEY = "audiencew:dashboard-conversations";
const CUSTOMERS_CACHE_KEY = "audiencew:dashboard-customers";
const DASHBOARD_VIEW_KEY = "audiencew:dashboard-active-view";
const DASHBOARD_CHANNEL_KEY = "audiencew:dashboard-active-channel";
const conversationChannels: ConversationChannel[] = ["whatsapp", "instagram", "x", "facebook", "google_maps", "website", "telegram", "email", "tiktok", "sms", "youtube", "linkedin", "snapchat"];

const MAX_PROFILE_LOGO_SOURCE_BYTES = 5 * 1024 * 1024;

async function prepareProfileLogo(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    throw new Error("LOGO_TYPE");
  }
  if (file.size > MAX_PROFILE_LOGO_SOURCE_BYTES) throw new Error("LOGO_SIZE");

  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width > 8000 || bitmap.height > 8000) throw new Error("LOGO_DIMENSIONS");
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("LOGO_PREPARE");
    const scale = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    context.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    return canvas.toDataURL("image/webp", 0.88);
  } finally {
    bitmap.close();
  }
}

function isViewKey(value: string | null): value is ViewKey {
  return !!value && allViewKeys.includes(value as ViewKey);
}

function isConversationChannel(value: string | null): value is ConversationChannel {
  return !!value && conversationChannels.includes(value as ConversationChannel);
}

function writeCachedList<T>(key: string, value: T[]) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The dashboard can keep working even if browser storage is unavailable.
  }
}

// Last ETag + payload per endpoint, kept in memory only (never the browser disk
// cache - these are private customer conversations). Endpoints that send an ETag
// (currently /api/conversations) answer 304 with no body when nothing changed, so
// the 3-second refresh costs a few bytes instead of re-sending the whole inbox.
const conditionalCache = new Map<string, { etag: string; data: unknown }>();

async function fetchData<T>(path: string) {
  const cached = conditionalCache.get(path);
  const response = await fetch(path, cached ? { headers: { "If-None-Match": cached.etag } } : undefined);
  if (response.status === 304 && cached) return cached.data as T;
  if (!response.ok) return null;
  const payload = (await response.json()) as { ok: boolean; data?: T; delta?: true };
  // Merged into the copy this request's ETag named, not whatever a later answer has put in the cache meanwhile.
  const data = payload.delta && cached ? mergeInbox(cached.data as Conversation[], payload as unknown as InboxDelta) as T
    : payload.ok && payload.data !== undefined ? payload.data : null;
  const etag = response.headers.get("etag");
  if (etag && data !== null) conditionalCache.set(path, { etag, data });
  return data;
}

/**
 * The inbox for what the user is looking at. Multi-project accounts: "all projects" is the combined inbox of every project the user belongs to;
 * a single project is its own inbox plus the conversations handed to the user from other projects. Everyone else: the normal inbox.
 */
async function fetchConversations(workspace: WorkspaceState | null): Promise<Conversation[] | null> {
  if (!workspace) return fetchData<Conversation[]>("/api/conversations?recent=1&delta=1");
  if (workspace.scope === "all") return fetchData<Conversation[]>("/api/workspaces/inbox?mode=all&recent=1");
  const own = await fetchData<Conversation[]>("/api/conversations?recent=1&delta=1");
  if (!own) return own;
  const extras = await fetchData<Conversation[]>("/api/workspaces/inbox?mode=extras&recent=1");
  if (!extras?.length) return own;
  return [...own, ...extras].sort((a, b) => (b.lastActivityAt || "").localeCompare(a.lastActivityAt || ""));
}

async function fetchQuickRepliesWithSuggestions() {
  await fetch("/api/quick-replies/sync", { method: "POST" }).catch(() => null);
  return fetchData<QuickReply[]>("/api/quick-replies");
}

/** Views whose own header is an H1 (BotView, AutomationsView, CampaignsView, EmailPromotionsView, ReportsView). */
const VIEWS_WITHOUT_OWN_H1 = new Set<ViewKey>(["inbox", "templates"]);

// The phone top bar has room for a word or two; the page below it carries the full name.
const SHORT_VIEW_TITLES: Partial<Record<ViewKey, readonly [string, string]>> = {
  contacts: ["العملاء", "Customers"], tags: ["العملاء", "Customers"], pipeline: ["العملاء", "Customers"],
  reports: ["التقارير", "Reports"], operations: ["التقارير", "Reports"], analytics: ["التحليلات", "Analytics"],
  ai: ["المساعد الذكي", "AI assistant"], knowledgeBase: ["المساعد الذكي", "AI assistant"],
  teams: ["الفريق", "Team"], employees: ["الفريق", "Team"], workHours: ["الفريق", "Team"],
  catalog: ["الكتالوج", "Catalog"], branches: ["الكتالوج", "Catalog"],
  campaigns: ["الحملات", "Campaigns"], emailPromotions: ["الحملات", "Campaigns"], segments: ["الحملات", "Campaigns"],
  bot: ["الرد الآلي", "Auto reply"], automations: ["الرد الآلي", "Auto reply"],
  settings: ["الإعدادات", "Settings"], integrations: ["الإعدادات", "Settings"], developers: ["الإعدادات", "Settings"], branding: ["الإعدادات", "Settings"]
};

export default function DashboardClient({ initialUser, subscription, invoices, campaignBalance, planAccess, workspaces: initialWorkspaces = null, workspacesLocked = false }: DashboardClientProps) {
  const router = useRouter();
  const restoredNavigationRef = useRef(false);
  const loadDashboardDataSeqRef = useRef(0);
  const loadDashboardDataInFlightRef = useRef(false);
  // Last conversations array seen. fetchData returns the cached array itself on a 304, so an unchanged list is the identical object.
  const lastConversationsRef = useRef<Conversation[] | null>(null);
  const lastFullLoadAtRef = useRef(0);
  const seenInboundMessageIdsRef = useRef<Set<string> | null>(null);
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState | null>(initialWorkspaces);
  const workspaceStateRef = useRef<WorkspaceState | null>(initialWorkspaces);
  const assigneesCacheRef = useRef<WorkspaceAssignee[] | null>(null);
  workspaceStateRef.current = workspaceState;
  const [activeView, setActiveView] = useState<ViewKey>("inbox");
  // The saved/URL view is restored in an effect after the first paint; hold the content back until then so a reload never flashes the inbox first.
  const [navRestored, setNavRestored] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [ownerStatus, setOwnerStatus] = useState<Employee["status"]>("متصل");
  const [teams, setTeams] = useState<Team[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);
  const [automationRules, setAutomationRules] = useState<AutomationRule[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [workSchedules, setWorkSchedules] = useState<WorkSchedule[]>([]);
  const [branding, setBranding] = useState({ name: "Linkly", logoDataUrl: "/assets/linkly-logo.png", color: "#178a82" });
  const [activeConversationId, setActiveConversationId] = useState("");
  const [filter, setFilter] = useState<ConversationFilter>(() =>
    initialUser.role === "مالك الحساب" || initialUser.role === "مشرف" ? "all" : "mine"
  );
  const [selectedChannel, setSelectedChannel] = useState<ConversationChannelFilter>("all");
  const [conversationSearch, setConversationSearch] = useState("");
  const deferredConversationSearch = useDeferredValue(conversationSearch);
  const [chatPanel, setChatPanel] = useState<ChatPanel>("chat");
  const [isSending, setIsSending] = useState(false);
  const sendingRef = useRef(false);
  const [selectedTemplate, setSelectedTemplate] = useState("");
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // The desktop sidebar shows names by default; each person can fold it to icons, remembered per account.
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  // False until the first answer of the dashboard's data request (or a saved copy of it) is on screen.
  const [dashboardDataLoaded, setDashboardDataLoaded] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  // The last inbox fingerprint seen (app/api/conversations/version).
  const inboxVersionRef = useRef("");
  // The drawer only exists below the sidebar breakpoint (dashboard.css, max-width: 1180px). Crossing it
  // (rotating a tablet, resizing a window) closes it, so an open drawer never carries over to a layout
  // where it is hidden while still locking the page's scroll and trapping focus.
  useEffect(() => {
    const drawerLayout = window.matchMedia("(max-width: 1180px)");
    const onChange = () => setMenuOpen(false);
    drawerLayout.addEventListener("change", onChange);
    return () => drawerLayout.removeEventListener("change", onChange);
  }, []);
  const [profileOpen, setProfileOpen] = useState(false);
  const [language, setLanguage] = useState<"ar" | "en">("ar");
  const t = (ar: string, en: string) => (language === "en" ? en : ar);
  const [draftStatus, setDraftStatus] = useState<Employee["status"]>("متصل");
  const [draftLanguage, setDraftLanguage] = useState<"ar" | "en">("ar");
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const profileLogoInputRef = useRef<HTMLInputElement>(null);
  const topLinksRef = useRef<HTMLDivElement | null>(null);
  const [profileLogo, setProfileLogo] = useState(initialUser.profileLogo ?? "");
  const [draftProfileLogo, setDraftProfileLogo] = useState(initialUser.profileLogo ?? "");
  const [profileFeedback, setProfileFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [profilePanel, setProfilePanel] = useState<"main" | "billing" | "security">("main");
  const [workspaces, setWorkspaces] = useState<{ tenantId: string; role: string; companyName: string; active: boolean }[]>([]);
  const [switchingWorkspaceId, setSwitchingWorkspaceId] = useState("");
  const [switchWorkspaceError, setSwitchWorkspaceError] = useState("");
  const [invoiceFromDate, setInvoiceFromDate] = useState("");
  const [invoiceToDate, setInvoiceToDate] = useState("");
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  // The owner can rename the company from the profile window; the delete confirmation follows the new name.
  const [companyName, setCompanyName] = useState(subscription?.companyName || "");
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [passwordFormOpen, setPasswordFormOpen] = useState(false);
  const [currentPasswordInput, setCurrentPasswordInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [confirmPasswordInput, setConfirmPasswordInput] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(Boolean(initialUser.twoFactorEnabled));
  const [twoFactorSaving, setTwoFactorSaving] = useState(false);
  const [twoFactorError, setTwoFactorError] = useState("");
  const [integrationStatus, setIntegrationStatus] = useState<IntegrationSettings["status"]>("pending");
  const [whatsappPaymentIssue, setWhatsappPaymentIssue] = useState(false);
  const [whatsappPayUrl, setWhatsappPayUrl] = useState("");
  const [instagramStatus, setInstagramStatus] = useState<IntegrationSettings["status"]>("pending");
  const [facebookStatus, setFacebookStatus] = useState<IntegrationSettings["status"]>("pending");
  const [telegramStatus, setTelegramStatus] = useState<IntegrationSettings["status"]>("pending");
  const [xStatus, setXStatus] = useState<IntegrationSettings["status"]>("pending");
  const [googleMapsStatus, setGoogleMapsStatus] = useState<IntegrationSettings["status"]>("pending");
  const [emailStatus, setEmailStatus] = useState<IntegrationSettings["status"]>("pending");

  const handleIntegrationChange = useCallback((settings: IntegrationSettings) => {
    if (settings.provider === "instagram" || settings.id === "meta-instagram") {
      setInstagramStatus(settings.status);
      return;
    }

    if (settings.provider === "telegram" || settings.id === "telegram-bot") {
      setTelegramStatus(settings.status);
      return;
    }

    if (settings.provider === "facebook" || settings.id === "meta-facebook") {
      setFacebookStatus(settings.status);
      return;
    }

    if (settings.provider === "x" || settings.id === "x-channel") {
      setXStatus(settings.status);
      return;
    }

    if (settings.provider === "google_maps" || settings.id === "google-maps") {
      setGoogleMapsStatus(settings.status);
      return;
    }

    if (settings.provider === "email" || settings.id === "email-channel") {
      setEmailStatus(settings.status);
      return;
    }

    setIntegrationStatus(settings.status);
  }, []);

  const fallbackEmployee: Employee = {
    id: initialUser.id,
    name: initialUser.name,
    role: initialUser.role === "مالك الحساب" || initialUser.role === "مشرف" ? initialUser.role : "موظف دعم",
    status: ownerStatus,
    permissions: initialUser.role === "مالك الحساب" ? "الكل" : "",
    email: initialUser.email,
    initial: getNameInitial(initialUser.name)
  };
  // Every tenant owner has a matching Employee row created alongside their
  // UserAccount (same dual-write pattern used everywhere else in this
  // codebase) - match by email like every other role, instead of the
  // literal id "emp-owner", which only ever existed for the seeded demo
  // tenant. Looking it up by that literal id silently failed for every
  // real tenant, so an owner's status change from the profile modal only
  // ever updated local state/localStorage and never reached the database -
  // the Employees/Teams page kept showing the stale, DB-backed status.
  const matchedEmployee = employees.find((employee) => employee.email.toLowerCase() === initialUser.email.toLowerCase());
  const currentEmployee = matchedEmployee ?? fallbackEmployee;
  const canViewAllConversations = canSeeAllConversations(initialUser, currentEmployee);
  const inboxTabsMode: "owner" | "supervisor" | "employee" = canViewAllConversations
    ? "owner"
    : currentEmployee.role === "مشرف"
      ? "supervisor"
      : "employee";
  const approvedTemplates = useMemo(() => templates.filter(isApprovedTemplate), [templates]);
  const filteredInvoices = useMemo(() => {
    if (!invoiceFromDate && !invoiceToDate) return invoices;
    return invoices.filter((invoice) => {
      const invoiceDate = invoice.createdAt.slice(0, 10);
      if (invoiceFromDate && invoiceDate < invoiceFromDate) return false;
      if (invoiceToDate && invoiceDate > invoiceToDate) return false;
      return true;
    });
  }, [invoices, invoiceFromDate, invoiceToDate]);
  const filteredInvoicesTotal = useMemo(
    () => filteredInvoices.filter((invoice) => invoice.status === "مكتمل").reduce((sum, invoice) => sum + invoice.amount, 0),
    [filteredInvoices]
  );
  // The server (app/api/conversations/route.ts -> getVisibleAssigneeNames)
  // already scopes conversations to what this user may see - including a
  // supervisor's team, via a "teams" view permission most supervisors don't
  // hold, so this list is trusted as-is rather than re-filtered client-side
  // against /api/teams (which 403s for them and would wrongly narrow it).
  const scopedConversations = conversations;
  // Multi-project accounts: only the inbox and the reports look across projects. Every other page works on the project being shown, so a
  // conversation of another project (which its own tenant owns) never reaches them. Reports count each conversation once, never the
  // ones handed over from a project the user does not belong to.
  const projectConversations = useMemo(
    () => workspaceState ? conversations.filter((conversation) => !conversation.crossProject && (!conversation.projectId || conversation.projectId === workspaceState.activeProjectId)) : conversations,
    [conversations, workspaceState]
  );
  const reportConversations = useMemo(
    () => workspaceState ? conversations.filter((conversation) => !conversation.crossProject && (workspaceState.scope === "all" || !conversation.projectId || conversation.projectId === workspaceState.activeProjectId)) : conversations,
    [conversations, workspaceState]
  );
  const scopedCustomers = useMemo<Customer[]>(() => {
    if (canViewAllConversations) return customers;

    const allowedCustomerIds = new Set(scopedConversations.map((conversation) => conversation.customerId));
    return customers.filter((customer) => allowedCustomerIds.has(customer.id));
  }, [canViewAllConversations, customers, scopedConversations]);
  const channelFilteredConversations = useMemo(() => {
    if (selectedChannel === "all") return scopedConversations;

    return scopedConversations.filter((conversation) => (conversation.channel || "whatsapp") === selectedChannel);
  }, [scopedConversations, selectedChannel]);

  useEffect(() => {
    const storedLanguage = window.localStorage.getItem("audiencew-language");
    if (storedLanguage === "ar" || storedLanguage === "en") setLanguage(storedLanguage);

    const storedOwnerStatus = window.localStorage.getItem(`audiencew-profile-status:${initialUser.id}`);
    if (storedOwnerStatus === "متصل" || storedOwnerStatus === "مشغول" || storedOwnerStatus === "غير متصل") {
      setOwnerStatus(storedOwnerStatus);
    }
    try {
      if (window.localStorage.getItem(`linkly-sidebar-expanded:${initialUser.id}`) === "0") setSidebarExpanded(false);
    } catch {
      // Storage unavailable: the sidebar simply stays expanded.
    }
    setPreferencesLoaded(true);
  }, [initialUser.id]);

  function toggleSidebarExpanded() {
    setSidebarExpanded((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(`linkly-sidebar-expanded:${initialUser.id}`, next ? "1" : "0");
      } catch {
        // The choice still applies for this visit.
      }
      return next;
    });
  }

  useEffect(() => {
    if (!preferencesLoaded) return;
    window.localStorage.setItem("audiencew-language", language);
  }, [language, preferencesLoaded]);

  // The sidebar/main columns size themselves against this (alongside
  // --trial-banner-h) so the quick-links bar doesn't push the page taller
  // than the viewport - same reasoning as TrialCountdownBanner's own height
  // measurement, just for this row instead.
  useLayoutEffect(() => {
    const el = topLinksRef.current;
    if (!el) {
      document.documentElement.style.setProperty("--top-links-h", "0px");
      return;
    }
    const update = () => document.documentElement.style.setProperty("--top-links-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      observer.disconnect();
      document.documentElement.style.setProperty("--top-links-h", "0px");
    };
  }, []);

  useEffect(() => {
    fetch("/api/settings/integration?channels=whatsapp,instagram,facebook,telegram,x,google_maps,email&summary=1", { cache: "no-store" })
      .then((response) => { if (!response.ok) throw new Error("Channel statuses unavailable"); return response.json(); })
      .then((data: { channels: Record<string, Pick<IntegrationSettings, "status">> }) => {
        setIntegrationStatus(data.channels.whatsapp?.status || "pending");
        setInstagramStatus(data.channels.instagram?.status || "pending");
        setFacebookStatus(data.channels.facebook?.status || "pending");
        setTelegramStatus(data.channels.telegram?.status || "pending");
        setXStatus(data.channels.x?.status || "pending");
        setGoogleMapsStatus(data.channels.google_maps?.status || "pending");
        setEmailStatus(data.channels.email?.status || "pending");
      })
      .catch(() => {});
    fetch("/api/whatsapp/payment-status")
      .then((response) => response.json())
      .then((data: { hasIssue?: boolean; payUrl?: string }) => {
        setWhatsappPaymentIssue(Boolean(data.hasIssue));
        setWhatsappPayUrl(data.payUrl || "");
      })
      .catch(() => setWhatsappPaymentIssue(false));
  }, []);
  const openConversation =
    channelFilteredConversations.find((conversation) => conversation.id === activeConversationId) ??
    emptyConversation;
  // The inbox brings only the latest messages; the rest of a long conversation is loaded while it is open, and again
  // whenever the inbox changes, so a deleted or transcribed older message is up to date too.
  const [thread, setThread] = useState<{ id: string; messages: Message[] }>({ id: "", messages: [] });
  useEffect(() => {
    const { id, messages } = openConversation;
    if (!id || messages.length < RECENT_MESSAGES) return;
    let cancelled = false;
    fetchData<Message[]>(`/api/conversations/${encodeURIComponent(id)}/messages`)
      .then((loaded) => { if (loaded && !cancelled) setThread({ id, messages: loaded }); })
      .catch(() => { /* The latest messages stay on screen; the next inbox change tries again. */ });
    return () => { cancelled = true; };
  }, [openConversation]);
  const activeConversation = useMemo(
    () => thread.id && thread.id === openConversation.id ? withThread(openConversation, thread.messages) : openConversation,
    [openConversation, thread]
  );
  const { drafts, message, composerMode, replyTargetId, setMessage, setComposerMode, setReplyTarget, clearSent } = useConversationDrafts(activeConversation.id);
  // Held here, not in the inbox, so a file waiting for review is still there after a visit to another page.
  const [heldAttachments, setHeldAttachments] = useState<HeldAttachments<MessageAttachment>>({});
  const activeConversationSnapshot = {
    id: activeConversation.id,
    customer: activeConversation.customer,
    phone: activeConversation.phone,
    initial: activeConversation.initial,
    assignee: activeConversation.assignee,
    status: activeConversation.status
  };
  const currentProfileStatus = currentEmployee?.status ?? "متصل";
  const accountInitial = getNameInitial(initialUser.name);
  const roleViews = useMemo(() => getAllowedViews(initialUser, currentEmployee), [currentEmployee, initialUser]);
  const visibleRoleViews = useMemo(
    () => roleViews.filter((view) => !planAccess.hiddenViews.includes(view)),
    [roleViews, planAccess.hiddenViews]
  );
  // The plan caps every role: a section it does not include is not shown at all (no locked entries).
  const allowedViews = useMemo(() => visibleRoleViews.filter((view) => !planAccess.lockedViews.includes(view)), [visibleRoleViews, planAccess.lockedViews]);
  const canReopenConversations = canViewAllConversations || currentEmployee.role === "مشرف";
  const canDeleteConversations = initialUser.role === "مالك الحساب" || initialUser.role === "مشرف";

  useEffect(() => {
    if (!profileOpen) return;
    setDraftStatus(currentProfileStatus);
    setDraftLanguage(language);
    setDraftProfileLogo(profileLogo);
    setProfileFeedback(null);
    setSwitchWorkspaceError("");
    fetch("/api/auth/my-workspaces")
      .then((response) => (response.ok ? response.json() : { data: [] }))
      .then((payload: { data?: typeof workspaces }) => setWorkspaces(payload.data || []))
      .catch(() => setWorkspaces([]));
    // Sync drafts only at the moment the dialog opens - re-running this
    // whenever currentProfileStatus/language change would overwrite the
    // user's in-progress picks with the still-unsaved values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileOpen]);

  async function handleSwitchWorkspace(tenantId: string) {
    setSwitchWorkspaceError("");
    setSwitchingWorkspaceId(tenantId);
    try {
      const response = await fetch("/api/auth/switch-workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId })
      });
      const payload = (await response.json()) as { ok: boolean; error?: string };
      if (!payload.ok) {
        setSwitchWorkspaceError(payload.error || t("تعذر تبديل الشركة", "Could not switch companies"));
        return;
      }
      setWorkspaces((current) => current.map((workspace) => ({ ...workspace, active: workspace.tenantId === tenantId })));
      router.replace("/dashboard?view=inbox");
      router.refresh();
    } finally {
      setSwitchingWorkspaceId("");
    }
  }

  async function handleProfileLogoChange(file?: File) {
    if (!file) return;
    setProfileFeedback(null);
    try {
      setDraftProfileLogo(await prepareProfileLogo(file));
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages: Record<string, [string, string]> = {
        LOGO_TYPE: ["يرجى اختيار صورة PNG أو JPG أو WebP.", "Please choose a PNG, JPG or WebP image."],
        LOGO_SIZE: ["حجم الصورة يجب ألا يتجاوز 5 ميجابايت.", "The image must not exceed 5 MB."],
        LOGO_DIMENSIONS: ["أبعاد الصورة كبيرة جدًا.", "The image dimensions are too large."],
        LOGO_PREPARE: ["تعذر تجهيز الصورة.", "Could not prepare the image."]
      };
      const [ar, en] = messages[code] ?? ["تعذر تجهيز الشعار.", "Could not prepare the logo."];
      setProfileFeedback({ type: "error", message: t(ar, en) });
    } finally {
      if (profileLogoInputRef.current) profileLogoInputRef.current.value = "";
    }
  }

  // `live: true` is the 3-second poll: it only asks for the conversations (an ETag makes that a tiny 304 when
  // nothing changed) and the customers when the conversations did. Everything else (employees, teams, tags,
  // templates, quick replies, automations, campaigns, work hours, branding) changes rarely and is reloaded by a
  // normal call - on mount, after a change the user makes, and about once a minute.
  const loadDashboardData = useCallback(async (options: { live?: boolean } = {}) => {
    const live = options.live === true;
    const requestId = ++loadDashboardDataSeqRef.current;
    loadDashboardDataInFlightRef.current = true;
    if (!live) lastFullLoadAtRef.current = Date.now();
    try {
      let nextConversations: Conversation[] | null;
      let nextCustomers: Customer[] | null = null;
      let nextEmployees: Employee[] | null = null;
      let nextTeams: Team[] | null = null;
      let nextTags: Tag[] | null = null;
      let nextTemplates: MessageTemplate[] | null = null;
      let nextQuickReplies: QuickReply[] | null = null;
      let nextAutomationRules: AutomationRule[] | null = null;
      let nextCampaigns: Campaign[] | null = null;
      let nextWorkSchedules: WorkSchedule[] | null = null;
      let nextBranding: { name: string; logoDataUrl: string; color: string } | null = null;

      if (live) {
        nextConversations = await fetchConversations(workspaceStateRef.current);
        if (nextConversations && nextConversations !== lastConversationsRef.current) {
          nextCustomers = await fetchData<Customer[]>("/api/customers");
        }
      } else {
        [
          nextConversations,
          nextCustomers,
          nextEmployees,
          nextTeams,
          nextTags,
          nextTemplates,
          nextQuickReplies,
          nextAutomationRules,
          nextCampaigns,
          nextWorkSchedules,
          nextBranding
        ] = await Promise.all([
          fetchConversations(workspaceStateRef.current),
          fetchData<Customer[]>("/api/customers"),
          fetchData<Employee[]>("/api/employees"),
          fetchData<Team[]>("/api/teams"),
          fetchData<Tag[]>("/api/tags"),
          fetchData<MessageTemplate[]>("/api/templates"),
          fetchQuickRepliesWithSuggestions(),
          fetchData<AutomationRule[]>("/api/automations"),
          fetchData<Campaign[]>("/api/campaigns"),
          fetchData<WorkSchedule[]>("/api/work-hours"),
          fetchData<{ name: string; logoDataUrl: string; color: string }>("/api/settings/branding")
        ]);
      }

      if (requestId !== loadDashboardDataSeqRef.current) return;

      if (nextConversations) {
        const inboundIds = new Set<string>();
        for (const conversation of nextConversations) {
          for (const message of conversation.messages) {
            if (message.direction === "in") inboundIds.add(message.id);
          }
        }
        const previouslySeen = seenInboundMessageIdsRef.current;
        if (previouslySeen) {
          const newSenderNames: string[] = [];
          for (const conversation of nextConversations) {
            const hasNewMessage = conversation.messages.some(
              (message) => message.direction === "in" && !previouslySeen.has(message.id)
            );
            if (hasNewMessage) newSenderNames.push(conversation.customer);
          }
          if (newSenderNames.length) {
            playNewMessageChime();
            showNewMessageNotification(newSenderNames);
          }
        }
        seenInboundMessageIdsRef.current = inboundIds;

        if (nextConversations !== lastConversationsRef.current) writeCachedList(CONVERSATIONS_CACHE_KEY, nextConversations);
        lastConversationsRef.current = nextConversations;
        setConversations(nextConversations);
        setActiveConversationId((currentId) =>
          currentId && nextConversations.some((conversation) => conversation.id === currentId)
            ? currentId
            : ""
        );
      }
      if (nextCustomers) {
        writeCachedList(CUSTOMERS_CACHE_KEY, nextCustomers);
        setCustomers(nextCustomers);
      }
      if (nextEmployees?.length) setEmployees(nextEmployees);
      if (nextTeams?.length) setTeams(nextTeams);
      if (nextTags) setTags(nextTags);
      if (nextTemplates?.length) {
        setTemplates(nextTemplates);
        setSelectedTemplate((currentTemplate) =>
          nextTemplates.some((template) => template.name === currentTemplate && isApprovedTemplate(template))
            ? currentTemplate
            : nextTemplates.find(isApprovedTemplate)?.name || nextTemplates[0].name
        );
      }
      if (nextQuickReplies) setQuickReplies(nextQuickReplies);
      if (nextAutomationRules) setAutomationRules(nextAutomationRules);
      if (nextCampaigns) setCampaigns(nextCampaigns);
      if (nextWorkSchedules) setWorkSchedules(nextWorkSchedules);
      if (nextBranding) setBranding(nextBranding);
    } catch {
      // Keep local fallback data visible if the API is temporarily unavailable.
    } finally {
      loadDashboardDataInFlightRef.current = false;
      setDashboardDataLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (googleMapsStatus !== "connected") return;

    let syncing = false;
    let cancelled = false;

    async function syncGoogleReviews() {
      if (syncing || cancelled) return;
      syncing = true;
      try {
        const response = await fetch("/api/google/reviews/sync", { method: "POST" });
        if (response.ok && !cancelled) await loadDashboardData();
      } finally {
        syncing = false;
      }
    }

    void syncGoogleReviews();
    const intervalId = window.setInterval(syncGoogleReviews, 5 * 60 * 1000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [googleMapsStatus, loadDashboardData]);

  useEffect(() => {
    window.localStorage.removeItem(CONVERSATIONS_CACHE_KEY);
    window.localStorage.removeItem(CUSTOMERS_CACHE_KEY);

    loadDashboardData();
  }, [loadDashboardData]);

  useEffect(() => {
    if (activeView === "operations") return;

    // Every tick is a light "live" refresh; the reference data (employees, teams, templates...) gets a full
    // reload at most once a minute, and on returning to the tab if it has been a while.
    const FULL_REFRESH_MS = 60_000;
    const RETURN_REFRESH_MS = 20_000;
    // The inbox is only downloaded when a tiny fingerprint says it changed (or every 30 s regardless, which
    // also covers the time-based fields); the fingerprint is checked every 5 seconds.
    const INBOX_SAFETY_MS = 30_000;
    const CHECK_MS = 5000;
    let lastInboxLoadAt = Date.now();
    let checking = false;
    const refresh = (fullAfterMs: number) => {
      if (document.visibilityState !== "visible" || loadDashboardDataInFlightRef.current) return;
      lastInboxLoadAt = Date.now();
      if (Date.now() - lastFullLoadAtRef.current >= fullAfterMs) void loadDashboardData();
      else void loadDashboardData({ live: true });
    };
    const poll = async () => {
      if (document.visibilityState !== "visible" || loadDashboardDataInFlightRef.current || checking) return;
      if (Date.now() - lastFullLoadAtRef.current >= FULL_REFRESH_MS || Date.now() - lastInboxLoadAt >= INBOX_SAFETY_MS) {
        refresh(FULL_REFRESH_MS);
        return;
      }
      checking = true;
      try {
        const response = await fetch("/api/conversations/version", { cache: "no-store" });
        if (!response.ok) return refresh(FULL_REFRESH_MS);
        const { version } = (await response.json()) as { version?: string };
        if (version && version === inboxVersionRef.current) return;
        inboxVersionRef.current = version || "";
        refresh(FULL_REFRESH_MS);
      } catch {
        refresh(FULL_REFRESH_MS);
      } finally {
        checking = false;
      }
    };
    const onReturn = () => refresh(RETURN_REFRESH_MS);

    const intervalId = window.setInterval(poll, CHECK_MS);

    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [activeView, loadDashboardData]);

  useEffect(() => {
    if (xStatus !== "connected") return;

    let syncing = false;
    const syncXMessages = async () => {
      if (syncing || document.visibilityState !== "visible") return;
      syncing = true;
      try {
        const response = await fetch("/api/x/sync", { method: "POST" });
        if (response.ok) {
          await loadDashboardData();
        }
      } finally {
        syncing = false;
      }
    };

    void syncXMessages();
    // X's dm_events endpoint has a tight rate-limit window - this poll used
    // to run every 30s on top of the /api/cron/campaigns cron already
    // hitting the same endpoint every minute, and the combined volume was
    // enough to trip a 429 that then blocks DM delivery entirely (both
    // paths share the same backoff) for the rest of that rate-limit window.
    // 90s keeps this feeling reasonably live while cutting request volume
    // well below what was tripping the limit.
    const intervalId = window.setInterval(syncXMessages, 90000);

    return () => window.clearInterval(intervalId);
  }, [loadDashboardData, xStatus]);

  useEffect(() => {
    const syncEmailInbox = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/email/sync", { method: "POST" })
        .then((response) => (response.ok ? response.json() : null))
        .then((result: { synced?: number } | null) => {
          if (result?.synced) void loadDashboardData();
        })
        .catch(() => {});
    };

    syncEmailInbox();
    const intervalId = window.setInterval(syncEmailInbox, 30000);
    return () => window.clearInterval(intervalId);
  }, [loadDashboardData]);

  useEffect(() => {
    requestNotificationPermissionOnce();
  }, []);

  useEffect(() => {
    writeCachedList(CONVERSATIONS_CACHE_KEY, conversations);
  }, [conversations]);

  useEffect(() => {
    writeCachedList(CUSTOMERS_CACHE_KEY, customers);
  }, [customers]);

  useEffect(() => {
    if (restoredNavigationRef.current || typeof window === "undefined") return;
    // Non-owner accounts start with fallbackEmployee's empty permissions
    // (see currentEmployee above) until /api/employees resolves, so
    // allowedViews is briefly just ["inbox"]. Restoring against that
    // narrowed, temporary list - and immediately marking restoration done -
    // permanently lost any other saved/URL view (e.g. reloading while on
    // "الأتمتة" always bounced back to the inbox). Wait for the real
    // employee record before attempting the one-time restore.
    if (initialUser.role !== "مالك الحساب" && employees.length === 0) return;

    const params = new URLSearchParams(window.location.search);
    const requestedView = params.get("view") || window.localStorage.getItem(DASHBOARD_VIEW_KEY);
    const requestedChannel = params.get("channel") || window.localStorage.getItem(DASHBOARD_CHANNEL_KEY);

    if (isViewKey(requestedView) && allowedViews.includes(requestedView)) {
      setActiveView(requestedView);
    }

    if (isConversationChannel(requestedChannel)) {
      setSelectedChannel(requestedChannel);
    }

    const requestedPhone = params.get("phone");
    if (requestedPhone) {
      void handleOpenConversationByPhone(requestedPhone, params.get("name") || undefined);
      // One-time entry point - strip it so a later reload/back-navigation
      // doesn't reopen (or re-upsert) the same conversation.
      const url = new URL(window.location.href);
      url.searchParams.delete("phone");
      url.searchParams.delete("name");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }

    restoredNavigationRef.current = true;
    setNavRestored(true);
    // This is a one-time restore gated by restoredNavigationRef, not a
    // reactive sync - intentionally excluding handleOpenConversationByPhone
    // (and the other closures already omitted above) from the deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedViews, initialUser.role, employees.length]);

  useEffect(() => {
    // Never leave the page blank if the restore is still waiting (e.g. the employees request failed).
    const timer = window.setTimeout(() => setNavRestored(true), 2500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!restoredNavigationRef.current || typeof window === "undefined") return;

    window.localStorage.setItem(DASHBOARD_VIEW_KEY, activeView);
    window.localStorage.setItem(DASHBOARD_CHANNEL_KEY, selectedChannel);

    const url = new URL(window.location.href);
    url.searchParams.set("view", activeView);

    if (activeView === "inbox" && selectedChannel !== "all") {
      url.searchParams.set("channel", selectedChannel);
    } else {
      url.searchParams.delete("channel");
    }

    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [activeView, selectedChannel]);

  useEffect(() => {
    if (!allowedViews.includes(activeView)) {
      setActiveView(allowedViews[0] ?? "inbox");
    }
  }, [activeView, allowedViews]);

  useEffect(() => {
    if (activeConversationId && !channelFilteredConversations.some((conversation) => conversation.id === activeConversationId)) {
      setActiveConversationId("");
    }
  }, [activeConversationId, channelFilteredConversations]);

  useEffect(() => {
    const clearActiveConversation = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || activeView !== "inbox" || !activeConversationId) return;

      setActiveConversationId("");
      setChatPanel("chat");
      setMobileChatOpen(false);
    };

    window.addEventListener("keydown", clearActiveConversation);

    return () => {
      window.removeEventListener("keydown", clearActiveConversation);
    };
  }, [activeConversationId, activeView]);

  useEffect(() => {
    if (!approvedTemplates.length) return;
    if (!approvedTemplates.some((template) => template.name === selectedTemplate)) {
      setSelectedTemplate(approvedTemplates[0].name);
    }
  }, [approvedTemplates, selectedTemplate]);

  const counts = useMemo<Record<ConversationFilter, number>>(() => {
    return {
      all: channelFilteredConversations.length,
      assigned: channelFilteredConversations.filter((conversation) => conversation.status === "assigned").length,
      unassigned: channelFilteredConversations.filter((conversation) => conversation.status === "unassigned").length,
      closed: channelFilteredConversations.filter((conversation) => conversation.status === "closed").length,
      mine: channelFilteredConversations.filter((conversation) => (conversation.assignee === initialUser.name || conversation.crossProject === true) && conversation.status !== "closed").length,
      unread: channelFilteredConversations.filter((conversation) => (conversation.unread || 0) > 0).length,
      escalated: channelFilteredConversations.filter((conversation) => conversation.isEscalated).length
    };
  }, [channelFilteredConversations, initialUser.name]);

  // Notification center feed (see conversation with the user) - reuses the
  // in-thread system_escalation notes already written for every escalation
  // instead of a separate notifications table; conversations here are
  // already server-scoped to what this user may see, same as the tabs above.
  const notifications = useMemo(() => {
    // The owner and supervisors hear about escalations; an employee hears about a reminder sent to them.
    const employee = inboxTabsMode === "employee";
    const items: { id: string; conversationId: string; customer: string; text: string; createdAt: string }[] = [];
    for (const conversation of conversations) {
      for (const message of conversation.messages) {
        const wanted = employee ? message.source?.type === "system_nudge" && conversation.assignee === initialUser.name : message.source?.type === "system_escalation";
        if (wanted && message.createdAt) {
          items.push({ id: message.id, conversationId: conversation.id, customer: conversation.customer, text: message.text, createdAt: message.createdAt });
        }
      }
    }
    return items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 20);
  }, [conversations, inboxTabsMode, initialUser.name]);

  const showBell = inboxTabsMode !== "employee" || notifications.length > 0;

  const visibleConversations = useMemo(() => {
    const query = deferredConversationSearch.trim().toLowerCase();

    return channelFilteredConversations.filter((conversation) => {
      const matchesFilter = filter === "all"
        || (filter === "mine" ? (conversation.assignee === initialUser.name || conversation.crossProject === true) && conversation.status !== "closed"
          : filter === "unread" ? (conversation.unread || 0) > 0
          : filter === "escalated" ? Boolean(conversation.isEscalated)
          : conversation.status === filter);
      const matchesSearch = query
        ? [conversation.customer, conversation.phone, conversation.lastMessage, conversation.assignee, ...conversation.tags]
            .join(" ")
            .toLowerCase()
            .includes(query)
        : true;

      return matchesFilter && matchesSearch;
    });
  }, [channelFilteredConversations, deferredConversationSearch, filter, initialUser.name]);

  function updateConversation(nextConversation: Conversation) {
    setConversations((current) => {
      const nextConversations = current.map((conversation) =>
        conversation.id === nextConversation.id ? nextConversation : conversation
      );

      writeCachedList(CONVERSATIONS_CACHE_KEY, nextConversations);
      return nextConversations;
    });
  }

  function handleOpenNotification(conversationId: string) {
    handleViewChange("inbox");
    handleOpenConversation(conversationId);
  }

  function handleViewChange(view: ViewKey) {
    if (!allowedViews.includes(view)) return;

    if (view === "inbox") {
      setSelectedChannel("all");
    }
    setActiveView(view);
    setMenuOpen(false);
  }

  function handleChannelChange(channel: ConversationChannel) {
    if (!allowedViews.includes("inbox")) return;

    setSelectedChannel(channel);
    setActiveView("inbox");
    setMenuOpen(false);
  }

  async function handleOpenConversation(conversationId: string) {
    if (!allowedViews.includes("inbox")) return;
    let conversation = scopedConversations.find((item) => item.id === conversationId);

    // Combined view of a multi-project account: a conversation of another project is opened by entering that project first.
    const workspace = workspaceStateRef.current;
    if (workspace && conversation?.projectId && conversation.projectId !== workspace.activeProjectId && !conversation.crossProject) {
      const response = await fetch("/api/workspaces/scope", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scope: conversation.projectId, keepScope: true }) });
      if (!response.ok) { notify(await readApiError(response, language), "error"); return; }
      try { window.sessionStorage.setItem("linkly-open-conversation", conversationId); } catch { /* the conversation just stays unselected */ }
      clearCachedLists();
      window.location.reload();
      return;
    }

    if (!conversation) {
      const response = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId: conversationId })
      });

      if (!response.ok) {
        notify(await readApiError(response, language), "error");
        return;
      }

      const payload = (await response.json()) as { ok: boolean; data?: Conversation; error?: string };
      if (!payload.ok || !payload.data) {
        notify(payload.error || t("تعذر فتح محادثة العميل", "Could not open the customer conversation"), "error");
        return;
      }

      conversation = payload.data;
      setConversations((current) => {
        const exists = current.some((item) => item.id === payload.data?.id);
        const nextConversations = exists
          ? current.map((item) => (item.id === payload.data?.id ? payload.data as Conversation : item))
          : [payload.data as Conversation, ...current];

        writeCachedList(CONVERSATIONS_CACHE_KEY, nextConversations);
        return nextConversations;
      });
    }

    if (!canViewAllConversations && !conversation) return;

    setActiveConversationId(conversation.id);
    if (activeView !== "inbox") {
      setSelectedChannel("all");
    }
    setActiveView("inbox");
    setChatPanel("chat");
    setMobileChatOpen(true);

    if (conversation?.unread) {
      updateConversation({ ...conversation, unread: undefined });
      void fetch(`/api/conversations/${conversation.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unread: 0 })
      });
    }
  }

  /**
   * Entry point for "send message" links outside the inbox tree (campaign
   * reports, segment lists) that only ever have a phone number, not a
   * customer id - e.g. from /dashboard?view=inbox&phone=...&name=... on
   * first load. The API route upserts the same customer a real inbound
   * WhatsApp message would create, so this always lands on a real
   * conversation, even for a phone-only lead never seen in the inbox before.
   */
  async function handleOpenConversationByPhone(phone: string, name?: string) {
    if (!allowedViews.includes("inbox")) return;
    const response = await fetch("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, name })
    });

    if (!response.ok) {
      notify(await readApiError(response, language), "error");
      return;
    }

    const payload = (await response.json()) as { ok: boolean; data?: Conversation; error?: string };
    if (!payload.ok || !payload.data) {
      notify(payload.error || t("تعذر فتح محادثة العميل", "Could not open the customer conversation"), "error");
      return;
    }

    const conversation = payload.data;
    setConversations((current) => {
      const exists = current.some((item) => item.id === conversation.id);
      const nextConversations = exists
        ? current.map((item) => (item.id === conversation.id ? conversation : item))
        : [conversation, ...current];

      writeCachedList(CONVERSATIONS_CACHE_KEY, nextConversations);
      return nextConversations;
    });

    setActiveConversationId(conversation.id);
    setSelectedChannel("all");
    setActiveView("inbox");
    setChatPanel("chat");
    setMobileChatOpen(true);
  }

  async function handleAssigneeChange(assignee: string) {
    if (!activeConversation.id) return;

    await handleAssignConversation(activeConversation.id, assignee);
  }

  async function handleAssignConversation(conversationId: string, assignee: string) {
    if (!canViewAllConversations) return;
    const conversation = conversations.find((item) => item.id === conversationId);
    if (!conversation) return;

    const status = assignee === "بدون موظف" ? "unassigned" : "assigned";
    updateConversation({
      ...conversation,
      assignee,
      status
    });

    const response = await fetch(`/api/conversations/${conversationId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assignee, status })
    });
    if (!response.ok) {
      notify(await readApiError(response, language), "error");
    }
    await loadDashboardData();
  }

  /** Takes conversations off the escalated list without replying (owner or supervisor): nothing reaches the customer. */
  async function handleDismissEscalation(conversationIds: string[]) {
    if (!conversationIds.length) return;
    if (conversationIds.length > 1 && !(await confirmDialog(
      t(`إزالة ${conversationIds.length} محادثة من التصعيد؟ لا يُرسل أي شيء للعملاء، ولا تُغلق المحادثات.`, `Remove ${conversationIds.length} conversations from the escalated list? Nothing is sent to the customers and they stay open.`),
      { confirmLabel: t("إزالة", "Remove"), cancelLabel: t("تراجع", "Cancel") }
    ))) return;
    const response = await fetch("/api/conversations/escalation", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: conversationIds }) }).catch(() => null);
    if (!response?.ok) notify(response ? await readApiError(response, language) : t("تعذر الاتصال بالخادم", "Could not reach the server"), "error");
    else notify(conversationIds.length > 1 ? t("أُزيلت المحادثات من التصعيد", "Removed from the escalated list") : t("أُزيلت من التصعيد", "Removed from the escalated list"), "success");
    await loadDashboardData();
  }

  async function handleNudgeAssignee(conversationId: string) {
    const response = await fetch("/api/conversations/escalation/nudge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: conversationId }) }).catch(() => null);
    if (!response?.ok) {
      notify(response ? await readApiError(response, language) : t("تعذر الاتصال بالخادم", "Could not reach the server"), "error");
      return;
    }
    const result = await response.json().catch(() => null) as { data?: { employee: string; devices: number } } | null;
    const employee = result?.data?.employee || "";
    notify(result?.data?.devices
      ? t(`أُرسل التنبيه إلى ${employee}`, `Reminder sent to ${employee}`)
      : t(`سُجّل التنبيه داخل المحادثة، لكن ${employee} لم يفعّل إشعارات التطبيق على أي جهاز.`, `The reminder is in the conversation, but ${employee} has not enabled app notifications on any device.`));
    await loadDashboardData();
  }

  /** Applies one action to several conversations through the same PATCH the single actions use, a few at a time, then reloads once. */
  async function handleBulkAction(conversationIds: string[], action: { type: "assign"; assignee: string } | { type: "close" } | { type: "reopen" } | { type: "delete" }) {
    if (!conversationIds.length) return;
    if (action.type === "delete") {
      await handleBulkDelete(conversationIds);
      return;
    }
    if (action.type === "assign" && !canViewAllConversations) return;
    if (action.type === "reopen" && !canReopenConversations) return;
    const selected = conversations.filter((item) => conversationIds.includes(item.id));
    // Closing skips what is already closed; reopening only touches closed ones.
    const targets = selected.filter((item) => action.type === "close" ? item.status !== "closed" : action.type === "reopen" ? item.status === "closed" : true);
    if (!targets.length) {
      notify(action.type === "close" ? t("المحادثات المحددة مغلقة أصلًا.", "The selected conversations are already closed.") : t("لا توجد محادثات مغلقة بين المحددة.", "None of the selected conversations is closed."), "error");
      return;
    }
    if (action.type === "close" && !(await confirmDialog(
      t(`إغلاق ${targets.length} محادثة؟ سيُرسل طلب التقييم للعملاء في القنوات المدعومة.`, `Close ${targets.length} conversations? Rating requests will be sent to customers on supported channels.`),
      { cancelLabel: t("تراجع", "Cancel") }
    ))) return;

    const patch = action.type === "assign"
      ? { assignee: action.assignee, status: action.assignee === "بدون موظف" ? "unassigned" : "assigned" }
      : { status: action.type === "close" ? "closed" : "assigned" };
    targets.forEach((conversation) => updateConversation({ ...conversation, ...patch } as Conversation));

    let failed = 0;
    let firstError = "";
    const queue = [...targets];
    const worker = async () => {
      for (let conversation = queue.shift(); conversation; conversation = queue.shift()) {
        const response = await fetch(`/api/conversations/${conversation.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch)
        }).catch(() => null);
        if (!response?.ok) {
          failed += 1;
          if (!firstError) firstError = response ? await readApiError(response, language) : t("تعذر الاتصال بالخادم", "Could not reach the server");
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    const doneLabel = action.type === "assign"
      ? t(`تم إسناد ${targets.length} محادثة إلى ${action.assignee === "بدون موظف" ? "بدون موظف" : action.assignee}.`, `${targets.length} conversations assigned to ${action.assignee === "بدون موظف" ? "no one" : action.assignee}.`)
      : action.type === "close"
        ? t(`تم إغلاق ${targets.length} محادثة.`, `${targets.length} conversations closed.`)
        : t(`تمت إعادة فتح ${targets.length} محادثة.`, `${targets.length} conversations reopened.`);
    if (failed) notify(t(`تعذر تنفيذ ${failed} من ${targets.length} محادثة. ${firstError}`, `Could not update ${failed} of ${targets.length} conversations. ${firstError}`), "error");
    else notify(doneLabel, "success");
    // Not awaited: the inbox clears its selection once this returns, and waiting for the reload would wipe whatever the
    // person selected in the meantime.
    void loadDashboardData();
  }

  async function handleConversationTagsChange(nextTags: string[]) {
    if (!activeConversation.id) return;

    updateConversation({
      ...activeConversation,
      tags: nextTags
    });

    const response = await fetch(`/api/conversations/${activeConversation.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tags: nextTags })
    });

    if (!response.ok) {
      notify(await readApiError(response, language), "error");
    }

    await loadDashboardData();
  }

  async function handleConversationStatusToggle() {
    if (!activeConversation.id) return;
    await handleConversationStatusToggleById(activeConversation.id);
  }

  async function handleConversationStatusToggleById(conversationId: string) {
    const conversation = conversations.find((item) => item.id === conversationId);
    if (!conversation) return;
    if (conversation.status === "closed" && !canReopenConversations) return;

    const status = conversation.status === "closed" ? "assigned" : "closed";
    updateConversation({
      ...conversation,
      status
    });

    const response = await fetch(`/api/conversations/${conversation.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status })
    }).catch(() => null);
    if (!response?.ok) notify(response ? await readApiError(response, language) : t("تعذر تغيير حالة المحادثة. حاول مجددًا.", "Couldn't change the conversation status. Try again."), "error");
    else if (status === "closed" && canReopenConversations) {
      // Closing takes one tap, so offer the way back right where the result is announced.
      notify(t("أُغلقت المحادثة", "Conversation closed"), "success", { label: t("تراجع", "Undo"), run: () => void reopenConversation({ ...conversation, status: "assigned" }) });
    }
    await loadDashboardData();
  }

  /** Undo for closing: takes the conversation itself, because the list in this closure may be older than the close. */
  async function reopenConversation(conversation: Conversation) {
    updateConversation(conversation);
    const response = await fetch(`/api/conversations/${conversation.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: conversation.status })
    }).catch(() => null);
    if (!response?.ok) notify(response ? await readApiError(response, language) : t("تعذر تغيير حالة المحادثة. حاول مجددًا.", "Couldn't change the conversation status. Try again."), "error");
    await loadDashboardData();
  }

  /** Deletes the selected conversations for good (owner or supervisor only), in the same way as deleting one. */
  async function handleBulkDelete(conversationIds: string[]) {
    if (!canDeleteConversations) return;
    const targets = conversations.filter((item) => conversationIds.includes(item.id));
    if (!targets.length) return;
    if (!(await confirmDialog(
      t(`حذف ${targets.length} محادثة نهائيًا؟ تُحذف الرسائل من صندوق المحادثات ولا يمكن التراجع.`, `Delete ${targets.length} conversations for good? Their messages are removed from the inbox and this cannot be undone.`),
      { tone: "danger", cancelLabel: t("تراجع", "Cancel") }
    ))) return;

    const deleted: string[] = [];
    let firstError = "";
    const queue = [...targets];
    const worker = async () => {
      for (let conversation = queue.shift(); conversation; conversation = queue.shift()) {
        const response = await fetch(`/api/conversations/${conversation.id}`, { method: "DELETE" }).catch(() => null);
        if (response?.ok) deleted.push(conversation.id);
        else if (!firstError) firstError = response ? await readApiError(response, language) : t("تعذر الاتصال بالخادم", "Could not reach the server");
      }
    };
    await Promise.all([worker(), worker(), worker()]);

    if (deleted.length) {
      setConversations((current) => {
        const nextConversations = current.filter((conversation) => !deleted.includes(conversation.id));
        writeCachedList(CONVERSATIONS_CACHE_KEY, nextConversations);
        return nextConversations;
      });
      if (deleted.includes(activeConversationId)) {
        setActiveConversationId("");
        setChatPanel("chat");
        setMobileChatOpen(false);
      }
    }
    const failed = targets.length - deleted.length;
    if (failed) notify(t(`تعذر حذف ${failed} من ${targets.length} محادثة. ${firstError}`, `Could not delete ${failed} of ${targets.length} conversations. ${firstError}`), "error");
    else notify(t(`تم حذف ${deleted.length} محادثة.`, `${deleted.length} conversations deleted.`), "success");
    // Not awaited: the inbox clears its selection once this returns, and waiting for the reload would wipe whatever the
    // person selected in the meantime.
    void loadDashboardData();
  }

  async function handleDeleteConversationById(conversationId: string) {
    if (!conversationId || !canDeleteConversations) return;
    const conversation = conversations.find((item) => item.id === conversationId);
    if (!conversation) return;
    if (!(await confirmDialog(t(`حذف محادثة ${conversation.customer}؟ سيتم حذف الرسائل من صندوق المحادثات فقط.`, `Delete the conversation with ${conversation.customer}? This only removes the messages from the inbox.`), { confirmLabel: t("حذف", "Delete") }))) return;

    const deletedConversationId = conversation.id;
    const response = await fetch(`/api/conversations/${deletedConversationId}`, {
      method: "DELETE"
    });

    if (!response.ok) {
      notify(await readApiError(response, language), "error");
      return;
    }

    setConversations((current) => {
      const nextConversations = current.filter((conversation) => conversation.id !== deletedConversationId);
      writeCachedList(CONVERSATIONS_CACHE_KEY, nextConversations);
      return nextConversations;
    });
    setActiveConversationId("");
    setChatPanel("chat");
    setMobileChatOpen(false);
    await loadDashboardData();
  }

  async function handleMarkConversationUnread(conversationId: string) {
    const conversation = conversations.find((item) => item.id === conversationId);
    if (!conversation) return;

    updateConversation({
      ...conversation,
      unread: Math.max(1, conversation.unread || 0)
    });

    const response = await fetch(`/api/conversations/${conversationId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unread: Math.max(1, conversation.unread || 0) })
    });

    if (!response.ok) {
      notify(await readApiError(response, language), "error");
    }

    await loadDashboardData();
  }

  async function handleSend(event: FormEvent<HTMLFormElement>, replyToMessageId?: string) {
    event.preventDefault();
    if (!activeConversation.id || sendingRef.current) return;
    const text = message.trim();
    const direction = composerMode === "note" ? "note" : "out";
    if (!text || activeConversation.status === "closed") return;
    if (activeConversation.windowExpired && direction !== "note") return;

    const conversationId = activeConversation.id;
    sendingRef.current = true;
    setIsSending(true);
    const abortTimer = new AbortController();
    const timeoutId = window.setTimeout(() => abortTimer.abort(), 30000);
    try {
      const response = await fetch(`/api/conversations/${activeConversation.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abortTimer.signal,
        body: JSON.stringify({
          direction,
          text,
          replyToMessageId,
          conversation: activeConversationSnapshot
        })
      });

      if (!response.ok) {
        notify(await readApiError(response, language), "error");
        return;
      }

      clearSent(conversationId, text, replyToMessageId);
      void loadDashboardData();
    } catch {
      notify(language === "en" ? "Couldn't send the message. Check your connection and try again." : "تعذر إرسال الرسالة. تحقق من اتصالك وحاول مجددًا.", "error");
    } finally {
      window.clearTimeout(timeoutId);
      sendingRef.current = false;
      setIsSending(false);
    }
  }

  async function handleSendTemplate(templateNameOverride?: string) {
    if (!activeConversation.id) return;

    const template =
      approvedTemplates.find((item) => item.name === templateNameOverride) ??
      approvedTemplates.find((item) => item.name === selectedTemplate) ??
      approvedTemplates[0];
    if (!template) {
      notify(t("لا توجد قوالب تسويقية معتمدة متاحة للإرسال.", "No approved marketing templates are available to send."), "info");
      return;
    }

    const response = await fetch(`/api/conversations/${activeConversation.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        direction: "out",
        text: template.message,
        messageType: "template",
        templateName: template.name,
        templateLanguage: template.language || "ar",
        forceWindowExpired: true,
        conversation: activeConversationSnapshot
      })
    });

    if (!response.ok) {
      await loadDashboardData();
      notify(await readApiError(response, language), "error");
      return;
    }

    await loadDashboardData();
  }

  /** Returns false when the attachment did not go out, so the composer keeps it for another try. */
  async function handleSendAttachment(attachment: MessageAttachment, onUploaded?: (share: number) => void) {
    if (!activeConversation.id) return false;
    if (activeConversation.windowExpired || activeConversation.status === "closed") return false;

    const file = dataUrlToBlob(attachment.url);
    if (!file) {
      notify(t("ملف المرفق غير صالح", "The attachment file is not valid"), "error");
      return false;
    }
    // The file goes up as raw bytes (a quarter smaller than base64), and the card shows how much has gone.
    // A request that never answers must not leave the card on "Sending..." for good: after the timeout the card
    // comes back for another try.
    const result = await postWithUploadProgress(
      `/api/conversations/${activeConversation.id}/messages`,
      attachmentFormData({
        direction: "out",
        text: "",
        attachment: { type: attachment.type, name: attachment.name, mimeType: attachment.mimeType },
        conversation: activeConversationSnapshot
      }, file, attachment.name),
      (share) => onUploaded?.(share),
      ATTACHMENT_SEND_TIMEOUT_MS
    );

    if (result.status < 200 || result.status >= 300) {
      const apiError = (result.body as { error?: string } | null)?.error;
      // Cloud Run answers an oversized request itself, without the JSON error the route gives.
      const message = apiError
        || (result.status === 413 ? chatAttachmentTooLargeMessage(attachment.type, language) : "")
        || (result.status === 0 ? t("تعذر إرسال المرفق. تحقق من اتصالك وحاول مجددًا.", "Couldn't send the attachment. Check your connection and try again.") : t("تعذر تنفيذ العملية", "Could not complete the operation"));
      notify(message, "error");
      return false;
    }

    void loadDashboardData();
    return true;
  }

  async function handleSendCommentReply(messageId: string, text: string) {
    if (!activeConversation.id) return;
    if (activeConversation.status === "closed") return;

    const response = await fetch(`/api/conversations/${activeConversation.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        direction: "out",
        text,
        replyToCommentId: messageId,
        conversation: activeConversationSnapshot
      })
    });

    if (!response.ok) {
      notify(await readApiError(response, language), "error");
      return;
    }

    await loadDashboardData();
  }

  async function handleDeleteMessage(messageId: string) {
    if (!activeConversation.id) return;

    // Always store the Arabic sentinel regardless of UI language - it's an
    // internal marker other views compare against, not a display string.
    // Views translate it for display via isDeletedMessage()/DELETED_MESSAGE_TEXT.
    updateConversation({
      ...activeConversation,
      lastMessage: DELETED_MESSAGE_TEXT,
      messages: activeConversation.messages.map((item) =>
        item.id === messageId ? { ...item, text: DELETED_MESSAGE_TEXT } : item
      )
    });

    await fetch(`/api/conversations/${activeConversation.id}/messages/${messageId}`, {
      method: "DELETE"
    });
    await loadDashboardData();
  }

  async function handleProfileStatusChange(nextStatus: Employee["status"]) {
    if (nextStatus === currentProfileStatus) return;

    if (!matchedEmployee) {
      setOwnerStatus(nextStatus);
      window.localStorage.setItem(`audiencew-profile-status:${initialUser.id}`, nextStatus);
      return;
    }

    const nextEmployee = { ...matchedEmployee, status: nextStatus };

    setEmployees((current) =>
      current.map((employee) => (employee.id === matchedEmployee.id ? nextEmployee : employee))
    );

    const response = await fetch(`/api/employees/${matchedEmployee.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: nextEmployee.name,
        email: nextEmployee.email,
        role: nextEmployee.role,
        status: nextEmployee.status,
        permissions: nextEmployee.permissions
      })
    });
    if (!response.ok) {
      await loadDashboardData();
      throw new Error(await readApiError(response, language));
    }
    await loadDashboardData();
  }

  async function handleProfileSave() {
    setProfileSaving(true);
    setProfileFeedback(null);
    try {
      if (draftStatus !== currentProfileStatus) await handleProfileStatusChange(draftStatus);
      if (draftProfileLogo !== profileLogo) {
        const response = await fetch("/api/auth/me", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profileLogo: draftProfileLogo })
        });
        if (!response.ok) throw new Error(await readApiError(response, draftLanguage));
        const result = (await response.json()) as { profileLogo: string };
        setProfileLogo(result.profileLogo);
      }
      setLanguage(draftLanguage);
      window.localStorage.setItem("audiencew-language", draftLanguage);
      setProfileFeedback(null);
      setProfileOpen(false);
    } catch (error) {
      const failMessage = draftLanguage === "en" ? "Could not save profile settings." : "تعذر حفظ إعدادات الملف الشخصي.";
      setProfileFeedback({ type: "error", message: error instanceof Error ? error.message : failMessage });
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleChangePassword() {
    setPasswordError("");
    if (newPasswordInput !== confirmPasswordInput) {
      setPasswordError(t("كلمتا السر الجديدتان غير متطابقتين", "The new passwords don't match"));
      return;
    }
    setPasswordSaving(true);
    try {
      const response = await fetch("/api/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: currentPasswordInput, newPassword: newPasswordInput })
      });
      if (!response.ok) throw new Error(await readApiError(response, language));
      setPasswordSuccess(true);
      setPasswordFormOpen(false);
      setCurrentPasswordInput("");
      setNewPasswordInput("");
      setConfirmPasswordInput("");
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : t("تعذر تغيير كلمة السر", "Could not change the password"));
    } finally {
      setPasswordSaving(false);
    }
  }

  async function handleToggleTwoFactor(enabled: boolean) {
    setTwoFactorError("");
    setTwoFactorSaving(true);
    try {
      const response = await fetch("/api/account/two-factor", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled })
      });
      if (!response.ok) throw new Error(await readApiError(response, language));
      setTwoFactorEnabled(enabled);
    } catch (error) {
      setTwoFactorError(error instanceof Error ? error.message : t("تعذر تحديث إعداد التحقق بخطوتين", "Could not update the two-factor setting"));
    } finally {
      setTwoFactorSaving(false);
    }
  }

  async function handleDeleteAccount() {
    setDeleting(true);
    setDeleteError("");
    try {
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmCompanyName: deleteConfirmText })
      });
      if (!response.ok) throw new Error(await readApiError(response, language));
      router.replace("/login");
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : t("تعذر حذف الحساب", "Could not delete the account"));
      setDeleting(false);
    }
  }

  function openProfile() {
    setDraftStatus(currentProfileStatus);
    setDraftLanguage(language);
    setDraftProfileLogo(profileLogo);
    setProfileFeedback(null);
    setProfileOpen(true);
  }

  // The current view's name: the mobile top bar shows it, and it is the page's H1 for views without their own.
  const currentViewTitle = (activeView === "reports" || activeView === "operations") && allowedViews.includes("operations") && allowedViews.includes("reports") ? (language === "en" ? "Reports & operations" : "التقارير والعمليات") : (activeView === "ai" || activeView === "knowledgeBase") && allowedViews.includes("ai") && allowedViews.includes("knowledgeBase") ? (language === "en" ? "AI assistant & knowledge base" : "مساعد AI وقاعدة المعرفة") : (activeView === "contacts" || activeView === "tags" || activeView === "pipeline") && allowedViews.includes("contacts") && (allowedViews.includes("pipeline")) ? (language === "en" ? "Customers, leads & tags" : "العملاء والعملاء المحتملون والوسوم") : (activeView === "contacts" || activeView === "tags") && allowedViews.includes("contacts") && allowedViews.includes("tags") ? (language === "en" ? "Customers & tags" : "العملاء والوسوم") : (activeView === "teams" || activeView === "employees" || activeView === "workHours") && allowedViews.includes("employees") && (allowedViews.includes("teams") || allowedViews.includes("workHours")) ? (language === "en" ? "Team, permissions & hours" : "الموظفون والفرق وساعات العمل") : (activeView === "catalog" || activeView === "branches") && (allowedViews.includes("catalog") || allowedViews.includes("branches")) ? (language === "en" ? "Catalog & branches" : "الكتالوج والفروع") : (activeView === "integrations" || activeView === "developers" || activeView === "branding") && allowedViews.includes("settings") ? (language === "en" ? navItemLabelsEn.settings : viewTitles.settings) : language === "en" ? navItemLabelsEn[activeView] : viewTitles[activeView];

  // After entering another project from the combined inbox the page reloads: open the conversation that was clicked.
  useEffect(() => {
    let pending = "";
    try { pending = window.sessionStorage.getItem("linkly-open-conversation") || ""; } catch { /* nothing to reopen */ }
    if (!pending || !conversations.some((item) => item.id === pending)) return;
    try { window.sessionStorage.removeItem("linkly-open-conversation"); } catch { /* ignore */ }
    void handleOpenConversation(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations]);

  const clearCachedLists = () => {
    window.localStorage.removeItem(CONVERSATIONS_CACHE_KEY);
    window.localStorage.removeItem(CUSTOMERS_CACHE_KEY);
  };
  const workspacesValue: WorkspacesContextValue = {
    state: workspaceState,
    locked: workspacesLocked && !workspaceState,
    selectScope: async (scope) => {
      const response = await fetch("/api/workspaces/scope", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scope }) });
      if (!response.ok) { notify(await readApiError(response, language), "error"); return false; }
      // Everything on screen belongs to the previous project: start clean.
      clearCachedLists();
      window.location.reload();
      return true;
    },
    createProject: async (name, color) => {
      const response = await fetch("/api/workspaces/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, color }) });
      if (!response.ok) return await readApiError(response, language);
      const payload = (await response.json()) as { ok: boolean; data?: WorkspaceState | null };
      if (payload.data) setWorkspaceState(payload.data);
      return "";
    },
    loadAssignees: async () => {
      if (assigneesCacheRef.current) return assigneesCacheRef.current;
      const rows = await fetchData<WorkspaceAssignee[]>("/api/workspaces/assignees");
      assigneesCacheRef.current = rows ?? [];
      return assigneesCacheRef.current;
    },
    assignAcross: async (conversationId, employeeId) => {
      const response = await fetch("/api/workspaces/assign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId, employeeId }) });
      if (!response.ok) return await readApiError(response, language);
      await loadDashboardData();
      return "";
    }
  };

  return (
    <LanguageProvider language={language}>
    <PlanAccessProvider access={planAccess}>
    <WorkspacesContext.Provider value={workspacesValue}>
    <DataLoadingProvider loading={!dashboardDataLoaded && conversations.length === 0 && customers.length === 0}>
    <div className={`dashboard-shell ${menuOpen ? "menu-open" : ""}${sidebarExpanded ? " sidebar-expanded" : ""} lang-${language}`} dir={language === "en" ? "ltr" : "rtl"}>
      {/* The app's confirmation dialog and toasts (lib/ui-dialogs.ts) - every view's confirm/notify lands here. */}
      <DialogHost language={language === "en" ? "en" : "ar"} />
      {/* Modals and popovers render outside the shell, so the page itself must follow the language too. */}
      <HtmlLangSync lang={language} dir={language === "en" ? "ltr" : "rtl"} />
      <a className="dashboard-skip-link" href="#dashboard-content">{language === "en" ? "Skip to content" : "تخطَّ إلى المحتوى"}</a>
      <div className="dashboard-top-banners">
        {subscription ? <TrialCountdownBanner status={subscription.status} renewalAt={subscription.renewalAt} language={language} /> : null}
        <RenewalBanner subscription={subscription} visible={initialUser.role === "مالك الحساب"} language={language} />
        <WhatsAppPaymentBanner visible={whatsappPaymentIssue} payUrl={whatsappPayUrl} language={language} />
      <DashboardTopActions
        containerRef={topLinksRef}
        language={language}
        showNotifications={showBell}
        notifications={notifications}
        onOpenNotification={handleOpenNotification}
        profileLogo={profileLogo}
        onOpenProfile={openProfile}
        isOwner={initialUser.role === "مالك الحساب"}
      />
      </div>
      {menuOpen ? (
        <div
          className="dashboard-menu-backdrop"
          onClick={closeMenu}
          aria-hidden="true"
        />
      ) : null}
      <DashboardSidebar
        activeView={activeView}
        allowedViews={allowedViews}
        integrationStatus={integrationStatus}
        instagramStatus={instagramStatus}
        facebookStatus={facebookStatus}
        telegramStatus={telegramStatus}
        xStatus={xStatus}
        googleMapsStatus={googleMapsStatus}
        emailStatus={emailStatus}
        planName={subscription?.plan || ""}
        branding={branding}
        language={language}
        mobileOpen={menuOpen}
        expanded={sidebarExpanded}
        onToggleExpanded={toggleSidebarExpanded}
        canManageBilling={initialUser.role === "مالك الحساب"}
        onClose={closeMenu}
        onOpenProfile={openProfile}
        selectedChannel={selectedChannel}
        onChangeView={handleViewChange}
        onChangeChannel={handleChannelChange}
      />

      <main className="dashboard-main" id="dashboard-content" tabIndex={-1}>
        {/* One H1 per page: views with a visible title of their own render it; the rest get this one. */}
        {VIEWS_WITHOUT_OWN_H1.has(activeView) ? <h1 className="visually-hidden">{currentViewTitle}</h1> : null}
        <MobileTopbar
          title={SHORT_VIEW_TITLES[activeView]?.[language === "en" ? 1 : 0] ?? currentViewTitle}
          language={language}
          menuOpen={menuOpen}
          onToggleMenu={() => setMenuOpen((value) => !value)}
          onOpenProfile={openProfile}
          notifications={showBell ? notifications : undefined}
          onOpenNotification={showBell ? handleOpenNotification : undefined}
        />
        <PwaInstallCoachmark />

        {!navRestored ? null : activeView === "inbox" ? (
          <InboxView
            onOpenByPhone={handleOpenConversationByPhone}
            activeConversation={activeConversation}
            assigneeOptions={[...employees.map((employee) => employee.name), "بدون موظف"]}
            canChangeAssignee={canViewAllConversations}
            canDeleteConversation={canDeleteConversations}
            canDeleteAnyMessage={canViewAllConversations}
            canReopenConversation={canReopenConversations}
            chatPanel={chatPanel}
            composerMode={composerMode}
            counts={counts}
            filter={filter}
            tabsMode={inboxTabsMode}
            message={message}
            drafts={drafts}
            replyTargetId={replyTargetId}
            onChangeReplyTarget={setReplyTarget}
            heldAttachments={heldAttachments}
            onChangeHeldAttachments={setHeldAttachments}
            quickReplies={quickReplies}
            search={conversationSearch}
            mobileChatOpen={mobileChatOpen}
            selectedTemplate={selectedTemplate}
            templates={templates}
            currentUserName={initialUser.name}
            selectedChannel={selectedChannel}
            tags={tags}
            visibleConversations={visibleConversations}
            onChangeAssignee={handleAssigneeChange}
            onDismissEscalation={initialUser.role === "مالك الحساب" || currentEmployee.role === "مشرف" ? handleDismissEscalation : undefined}
            onNudgeAssignee={initialUser.role === "مالك الحساب" || currentEmployee.role === "مشرف" ? handleNudgeAssignee : undefined}
            onBulkAction={handleBulkAction}
            onChangeChatPanel={setChatPanel}
            onChangeComposerMode={setComposerMode}
            onChangeFilter={setFilter}
            onChangeMessage={setMessage}
            onChangeSearch={setConversationSearch}
            onChangeChannel={(channel) => channel === "all" ? handleViewChange("inbox") : handleChannelChange(channel)}
            onChangeSelectedConversation={handleOpenConversation}
            onChangeSelectedTemplate={setSelectedTemplate}
            onChangeTags={handleConversationTagsChange}
            onAssignConversation={handleAssignConversation}
            onCloseConversation={handleConversationStatusToggle}
            onDeleteConversationById={handleDeleteConversationById}
            onDeleteMessage={handleDeleteMessage}
            onMarkConversationUnread={handleMarkConversationUnread}
            onToggleConversationStatus={handleConversationStatusToggleById}
            onSend={handleSend}
            isSending={isSending}
            onSendAttachment={handleSendAttachment}
            onSendCommentReply={handleSendCommentReply}
            onSendTemplate={handleSendTemplate}
            onSetMobileChatOpen={setMobileChatOpen}
          />
        ) : (
          <DashboardViewRouter
            conversations={projectConversations}
            reportConversations={reportConversations}
            customers={scopedCustomers}
            employees={employees}
            quickReplies={quickReplies}
            automationRules={automationRules}
            campaigns={campaigns}
            workSchedules={workSchedules}
            tags={tags}
            teams={teams}
            templates={templates}
            whatsappConnected={integrationStatus === "connected"}
            branding={branding}
            onIntegrationChange={handleIntegrationChange}
            onRefreshData={loadDashboardData}
            onOpenConversation={handleOpenConversation}
            canViewOperations={allowedViews.includes("operations")}
            canViewReports={allowedViews.includes("reports")}
            canViewAi={allowedViews.includes("ai")}
            canViewKnowledgeBase={allowedViews.includes("knowledgeBase")}
            canViewContacts={allowedViews.includes("contacts")}
            canViewTags={allowedViews.includes("tags")}
            canViewPipeline={allowedViews.includes("pipeline")}
            canViewTeams={allowedViews.includes("teams")}
            canViewEmployees={allowedViews.includes("employees")}
            canViewWorkHours={allowedViews.includes("workHours")}
            canViewSettings={allowedViews.includes("settings")}
            canViewIntegrations={allowedViews.includes("integrations")}
            canViewDevelopers={allowedViews.includes("developers")}
            canViewCatalog={allowedViews.includes("catalog")}
            canViewBranches={allowedViews.includes("branches")}
            canViewBranding={allowedViews.includes("branding")}
            canViewCampaigns={allowedViews.includes("campaigns")}
            canViewEmailPromotions={allowedViews.includes("emailPromotions")}
            canViewBot={allowedViews.includes("bot")}
            canViewAutomations={allowedViews.includes("automations")}
            view={activeView}
          />
        )}
      </main>

      {profileOpen ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setProfileOpen(false)}>
          <section className={`account-modal${profilePanel === "main" ? " profile-modal-compact profile-pro" : ""}`} role="dialog" aria-modal="true" aria-label={t("الملف الشخصي", "Profile")} onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <button className="icon-btn icon-btn-close" type="button" aria-label={t("إغلاق", "Close")} onClick={() => setProfileOpen(false)}>
                ×
              </button>
              <h2>{profilePanel === "billing" && initialUser.role === "مالك الحساب" ? t("الفواتير والاشتراك", "Billing & subscription") : profilePanel === "security" ? t("الأمان", "Security") : t("الملف الشخصي", "Profile")}</h2>
            </header>
            <div className={`account-modal-body${profilePanel === "main" ? " profile-compact" : ""}`}>
              {profilePanel === "main" ? (
                <>
                  <section className="profile-hero">
                    <span className={`profile-hero-avatar ${draftProfileLogo ? "has-logo" : ""}`}>
                      {draftProfileLogo ? <Image src={draftProfileLogo} alt={t("معاينة شعار الحساب", "Account logo preview")} width={96} height={96} unoptimized /> : accountInitial}
                    </span>
                    <div className="profile-hero-text">
                      <h3>{initialUser.name}</h3>
                      <CompanyNameField name={companyName} canEdit={initialUser.role === "مالك الحساب"} language={language} onSaved={(name) => { setCompanyName(name); setWorkspaces((list) => list.map((workspace) => workspace.active ? { ...workspace, companyName: name } : workspace)); }} />
                      <div className="profile-hero-badges">
                        <span className="profile-chip role">{billingLabel(initialUser.role, language)}</span>
                        <span className={`profile-chip status ${draftStatus === "متصل" ? "online" : draftStatus === "مشغول" ? "busy" : "offline"}`}>{statusLabel(draftStatus, t)}</span>
                      </div>
                    </div>
                    <div className="profile-hero-actions">
                      <input
                        ref={profileLogoInputRef}
                        className="visually-hidden"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(event) => void handleProfileLogoChange(event.target.files?.[0])}
                      />
                      <button className="profile-hero-btn" type="button" onClick={() => profileLogoInputRef.current?.click()}>{t("رفع الشعار", "Upload logo")}</button>
                      {draftProfileLogo ? <button className="profile-hero-btn" type="button" onClick={() => setDraftProfileLogo("")}>{t("حذف الشعار", "Remove logo")}</button> : null}
                      <small>{t("PNG أو JPG أو WebP، ويُحسَّن تلقائيًا.", "PNG, JPG or WebP, optimized automatically.")}</small>
                    </div>
                  </section>
                  <div className="account-info-grid">
                    <div><span>{t("البريد الإلكتروني", "Email")}</span><b>{initialUser.email}</b></div>
                    <div><span>{t("الباقة", "Plan")}</span><b>{subscription?.plan ? planDisplayName(subscription.plan, language) : t("لم يتم تحديد الباقة", "No plan selected")}</b></div>
                    <div><span>{t("حالة ربط واتساب", "WhatsApp connection")}</span><b>{integrationStatus === "connected" ? t("متصل", "Connected") : integrationStatus === "pending" ? t("قيد الإعداد", "Pending setup") : t("لم يتم الربط بعد", "Not connected yet")}</b></div>
                  </div>
                  {workspaces.length > 1 ? (
                    <div className="workspace-switcher">
                      <b>{t("التبديل بين الشركات", "Switch Company")}</b>
                      {switchWorkspaceError ? <p className="form-error">{switchWorkspaceError}</p> : null}
                      <div className="workspace-switcher-list">
                        {workspaces.map((workspace) => (
                          <button
                            key={workspace.tenantId}
                            type="button"
                            className={`workspace-switcher-item ${workspace.active ? "active" : ""}`}
                            disabled={workspace.active || switchingWorkspaceId === workspace.tenantId}
                            onClick={() => void handleSwitchWorkspace(workspace.tenantId)}
                          >
                            <span>{workspace.companyName || workspace.tenantId}</span>
                            <small>{billingLabel(workspace.role, language)}</small>
                            {workspace.active ? <em>{t("الحالية", "Current")}</em> : switchingWorkspaceId === workspace.tenantId ? <em>{t("جاري التبديل…", "Switching…")}</em> : null}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <div className="status-picker">
                    <span>{t("حالتك", "Your status")}</span>
                    <div className="status-picker-options">
                      {(["متصل", "مشغول", "غير متصل"] as const).map((status) => (
                        <button
                          key={status}
                          type="button"
                          className={`${draftStatus === status ? "active" : ""} ${status === "متصل" ? "online" : status === "مشغول" ? "busy" : "offline"}`}
                          aria-pressed={draftStatus === status}
                          onClick={() => setDraftStatus(status)}
                        >
                          {statusLabel(status, t)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="theme-picker">
                    <span>{draftLanguage === "en" ? "Language" : "اللغة"}</span>
                    <div className="theme-picker-options">
                      {([["ar", "العربية"], ["en", "English"]] as const).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          className={draftLanguage === value ? "active" : ""}
                          aria-pressed={draftLanguage === value}
                          onClick={() => setDraftLanguage(value)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="profile-actions">
                    {initialUser.role === "مالك الحساب" ? (
                      <button className="btn soft" type="button" onClick={() => setProfilePanel("billing")}>{t("الفواتير والاشتراك", "Billing & subscription")}</button>
                    ) : null}
                    <button className="btn soft" type="button" onClick={() => setProfilePanel("security")}>{t("الأمان", "Security")}</button>
                  </div>
                </>
              ) : profilePanel === "billing" && initialUser.role === "مالك الحساب" ? (
                <>
                  <div className="profile-detail-panel">
                    <div><span>{t("الباقة الحالية", "Current plan")}</span><b>{subscription?.plan || t("لم يتم تحديد الباقة", "No plan selected")}</b></div>
                    <div><span>{t("حالة الاشتراك", "Subscription status")}</span><b>{billingLabel(subscription?.status, language)}</b></div>
                    <div><span>{t("تجديد الاشتراك", "Renewal")}</span><b>{billingLabel(subscription?.billingCycle, language)}{subscription?.renewalAt ? ` · ${formatDateTime(subscription.renewalAt, language)}` : ""}</b></div>
                    {!planAccess.lockedViews.includes("campaigns") ? <div><span>{t("رصيد الحملات", "Campaign balance")}</span><b>{t(`${campaignBalance.toLocaleString("ar")} رسالة متاحة`, `${formatNumber(campaignBalance)} messages available`)}</b></div> : null}
                  </div>
                  <div className="invoice-list">
                    <h3>{t("الفواتير", "Invoices")}</h3>
                    <div className="invoice-filter">
                      <label>
                        {t("من", "From")}
                        <input type="date" value={invoiceFromDate} onChange={(event) => setInvoiceFromDate(event.target.value)} />
                      </label>
                      <label>
                        {t("إلى", "To")}
                        <input type="date" value={invoiceToDate} onChange={(event) => setInvoiceToDate(event.target.value)} />
                      </label>
                      {invoiceFromDate || invoiceToDate ? (
                        <button type="button" className="btn soft" onClick={() => { setInvoiceFromDate(""); setInvoiceToDate(""); }}>
                          {t("مسح", "Clear")}
                        </button>
                      ) : null}
                      <a
                        className="btn soft"
                        href={`/billing/invoices/print${invoiceFromDate || invoiceToDate || language === "en" ? `?${[invoiceFromDate ? `from=${invoiceFromDate}` : "", invoiceToDate ? `to=${invoiceToDate}` : "", language === "en" ? "lang=en" : ""].filter(Boolean).join("&")}` : ""}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t("تنزيل كشف الفترة", "Download period statement")}
                      </a>
                    </div>
                    {(invoiceFromDate || invoiceToDate) ? (
                      <p className="invoice-total-line">
                        {t("إجمالي الفواتير المدفوعة خلال الفترة:", "Total paid invoices in this period:")}{" "}
                        <b>{t(`${filteredInvoicesTotal.toLocaleString("ar")} ر.س`, `${formatNumber(filteredInvoicesTotal)} SAR`)}</b>
                      </p>
                    ) : null}
                    {filteredInvoices.length === 0 ? (
                      <p className="muted-copy">{t("لا توجد فواتير في هذه الفترة.", "No invoices in this period.")}</p>
                    ) : (
                      filteredInvoices.map((invoice) => (
                        <div className="invoice-row" key={invoice.id}>
                          <div>
                            <b>{invoice.source === "اشتراك" ? t("اشتراك", "Subscription") : invoice.source === "مساحة تخزين" ? t("مساحة تخزين", "Extra storage") : t("شحن رسائل حملات", "Campaign top-up")}</b>
                            <span>{formatDateTime(invoice.createdAt, language)}</span>
                          </div>
                          <div className="invoice-row-amount">
                            <b>{t(`${invoice.amount.toLocaleString("ar")} ر.س`, `${formatNumber(invoice.amount)} SAR`)}</b>
                            <span className={`invoice-status ${invoice.status === "مكتمل" ? "paid" : "pending"}`}>{billingLabel(invoice.status, language)}</span>
                          </div>
                          <a className="invoice-print-link" href={`/billing/invoice/${invoice.id}${language === "en" ? "?lang=en" : ""}`} target="_blank" rel="noopener noreferrer">
                            {t("طباعة", "Print")}
                          </a>
                        </div>
                      ))
                    )}
                  </div>
                </>
              ) : (
                <div className="profile-detail-panel">
                  <div><span>{t("تسجيل الدخول", "Sign-in")}</span><b>{t("البريد الإلكتروني وكلمة المرور", "Email and password")}</b></div>
                  <div className="password-change-block">
                    {!passwordFormOpen ? (
                      <button
                        className="btn soft"
                        type="button"
                        onClick={() => {
                          setPasswordFormOpen(true);
                          setPasswordError("");
                          setPasswordSuccess(false);
                          setCurrentPasswordInput("");
                          setNewPasswordInput("");
                          setConfirmPasswordInput("");
                        }}
                      >
                        {t("تغيير كلمة السر", "Change password")}
                      </button>
                    ) : (
                      <div className="danger-zone-confirm">
                        <label>
                          {t("كلمة السر الحالية", "Current password")}
                          <input type="password" autoComplete="current-password" value={currentPasswordInput} onChange={(event) => setCurrentPasswordInput(event.target.value)} disabled={passwordSaving} />
                        </label>
                        <label>
                          {t("كلمة السر الجديدة", "New password")}
                          <input type="password" autoComplete="new-password" value={newPasswordInput} onChange={(event) => setNewPasswordInput(event.target.value)} disabled={passwordSaving} />
                        </label>
                        <label>
                          {t("تأكيد كلمة السر الجديدة", "Confirm new password")}
                          <input type="password" autoComplete="new-password" value={confirmPasswordInput} onChange={(event) => setConfirmPasswordInput(event.target.value)} disabled={passwordSaving} />
                        </label>
                        {passwordError ? <p className="form-error">{passwordError}</p> : null}
                        <div className="danger-zone-actions">
                          <button className="btn soft" type="button" disabled={passwordSaving} onClick={() => setPasswordFormOpen(false)}>{t("إلغاء", "Cancel")}</button>
                          <button
                            className="btn primary"
                            type="button"
                            disabled={passwordSaving || !currentPasswordInput || !newPasswordInput || !confirmPasswordInput}
                            onClick={() => void handleChangePassword()}
                          >
                            {passwordSaving ? t("جارٍ الحفظ...", "Saving...") : t("حفظ كلمة السر الجديدة", "Save new password")}
                          </button>
                        </div>
                      </div>
                    )}
                    {passwordSuccess ? <p className="profile-save-feedback success" role="status">{t("تم تغيير كلمة السر بنجاح", "Password changed successfully")}</p> : null}
                  </div>
                  <div className="password-change-block">
                    <div><span>{t("التحقق بخطوتين", "Two-factor authentication")}</span><b>{t("رمز يُرسل إلى بريدك الإلكتروني عند كل تسجيل دخول", "A code emailed to you on every sign-in")}</b></div>
                    <label className="automation-switch">
                      <input
                        type="checkbox"
                        checked={twoFactorEnabled}
                        disabled={twoFactorSaving}
                        aria-label={twoFactorEnabled ? t("إيقاف التحقق بخطوتين", "Disable two-factor authentication") : t("تفعيل التحقق بخطوتين", "Enable two-factor authentication")}
                        onChange={(event) => handleToggleTwoFactor(event.target.checked)}
                      />
                      <span>{twoFactorEnabled ? t("مفعّل", "Enabled") : t("متوقف", "Disabled")}</span>
                    </label>
                    {twoFactorError ? <p className="form-error">{twoFactorError}</p> : null}
                  </div>
                  <div><span>{t("آخر دخول", "Last sign-in")}</span><b>{initialUser.lastLoginAt ? formatDateTime(initialUser.lastLoginAt) : t("لا توجد بيانات بعد", "No data yet")}</b></div>
                  <div><span>{t("الصلاحيات", "Permissions")}</span><b>{billingLabel(initialUser.role, language)}</b></div>
                  {initialUser.role === "مالك الحساب" ? (
                    <div className="danger-zone">
                      <b>{t("منطقة الخطر", "Danger zone")}</b>
                      <p className="muted-copy">{t("حذف الحساب يمسح كل بيانات الشركة نهائيًا: المحادثات، العملاء، الحملات، الموظفون، وسجل الفواتير. لا يمكن التراجع عن هذا الإجراء.", "Deleting the account permanently erases all of the company's data: conversations, customers, campaigns, employees, and billing history. This cannot be undone.")}</p>
                      {!deleteAccountOpen ? (
                        <button className="btn danger" type="button" onClick={() => { setDeleteAccountOpen(true); setDeleteConfirmText(""); setDeleteError(""); }}>{t("حذف الحساب نهائيًا", "Permanently delete account")}</button>
                      ) : (
                        <div className="danger-zone-confirm">
                          <label>
                            {t(`للتأكيد، اكتب اسم الشركة بالضبط: ${companyName}`, `To confirm, type the company name exactly: ${companyName}`)}
                            <input type="text" value={deleteConfirmText} onChange={(event) => setDeleteConfirmText(event.target.value)} disabled={deleting} />
                          </label>
                          {deleteError ? <p className="form-error">{deleteError}</p> : null}
                          <div className="danger-zone-actions">
                            <button className="btn soft" type="button" disabled={deleting} onClick={() => setDeleteAccountOpen(false)}>{t("إلغاء", "Cancel")}</button>
                            <button
                              className="btn danger"
                              type="button"
                              disabled={deleting || !companyName || deleteConfirmText.trim() !== companyName}
                              onClick={() => void handleDeleteAccount()}
                            >
                              {deleting ? t("جارٍ الحذف...", "Deleting...") : t("تأكيد الحذف النهائي", "Confirm permanent deletion")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
              {profileFeedback ? <p className={`profile-save-feedback ${profileFeedback.type}`} role="status">{profileFeedback.message}</p> : null}
            </div>
            <footer className="modal-foot">
              {profilePanel === "main" ? (
                <button className="btn profile-signout" type="button" onClick={async () => {
                  if (await confirmDialog(t("هل تريد تسجيل الخروج من لوحة Linkly؟", "Sign out of Linkly?"), { confirmLabel: t("تسجيل الخروج", "Sign out") })) {
                    setProfileOpen(false);
                    fetch("/api/auth/logout", { method: "POST" }).finally(() => {
                      router.replace("/login");
                    });
                  }
                }}>{t("تسجيل الخروج", "Sign out")}</button>
              ) : <button className="btn soft" type="button" onClick={() => setProfilePanel("main")}>{t("رجوع", "Back")}</button>}
              <button
                className="btn soft"
                type="button"
                onClick={() => {
                  setDraftStatus(currentProfileStatus);
                  setDraftLanguage(language);
                  setDraftProfileLogo(profileLogo);
                  setProfileOpen(false);
                  setProfilePanel("main");
                }}
              >
                {t("إلغاء", "Cancel")}
              </button>
              <button
                className="btn primary"
                type="button"
                disabled={profileSaving}
                onClick={() => void handleProfileSave()}
              >
                {profileSaving ? t("جاري الحفظ...", "Saving...") : t("حفظ", "Save")}
              </button>
            </footer>
          </section>
        </div>
      ) : null}
    </div>
    </DataLoadingProvider>
    </WorkspacesContext.Provider>
    </PlanAccessProvider>
    </LanguageProvider>
  );
}
