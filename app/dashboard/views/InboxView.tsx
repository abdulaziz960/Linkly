"use client";

import { notify } from "../../../lib/ui-dialogs";
import type { WorkspaceAssignee, WorkspaceState } from "../../../lib/workspaces/types";
import { useWorkspaces } from "../workspaces/WorkspacesContext";
import { useDataLoading } from "../data-loading-context";
import { EmptyState, SkeletonLines } from "../components/StateBlocks";

import { PageHero } from "../components/PageHero";
import AdSourceBanner from "../components/AdSourceBanner";
import LeadStatusControl from "../components/LeadStatusControl";
import CustomerCarOrders from "../components/CustomerCarOrders";
import { usePlanAccess } from "../plan-access-context";
import { JumpToLatest, MessageTicks, PendingAttachmentBar, RecordingBar, useAutoGrow, useChatScroll, type ActiveRecording } from "../components/chat-experience";
import { byLongestWaiting, holdAttachment, isGroupedMessage, releaseAttachment, restoreFailedText, setAttachmentSending, setAttachmentUploaded, settleAttachment, waitingSince, type ConversationDrafts, type HeldAttachments } from "../../../lib/chat-ui";
import { chatAttachmentTooLargeMessage, isChatAttachmentTooLarge } from "../../../lib/chat-attachment-limits";
import { ChangeEvent, CSSProperties, Dispatch, Fragment, FormEvent, memo, RefObject, SetStateAction, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { messageDayLabel, riyadhDayKey } from "../../../lib/time";
import FilterButton from "../components/FilterButton";
import CustomSelect from "../../components/CustomSelect";
import LinkifiedText from "../components/LinkifiedText";
import MediaViewer, { type ViewerItem } from "../components/MediaViewer";
import type {
  ChatPanel,
  ComposerMode,
  Conversation,
  ConversationChannel,
  ConversationChannelFilter,
  ConversationFilter,
  MessageAttachment,
  MessageTemplate,
  QuickReply,
  Tag
} from "../types";
import { statusLabel } from "../utils/conversation";
import { enterAddsNewLine } from "../utils/enter-key";
import { ChannelIcon } from "./SettingsView";
import ConversationExportDialog from "../components/ConversationExportDialog";
import { ConversationSummaryCard } from "../components/ConversationSummaryCard";
import { EscalationNudge } from "../components/EscalationNudge";
import { TemplatePickerDialog } from "../components/TemplatePickerDialog";
import { isDeletedMessageText, useLanguage } from "../i18n";
import { getChannelName } from "../../channel-names";
import { accountFailureText } from "../../../lib/campaign-metrics";
import { aiOperations, type AiOperation } from "../../../lib/ai-types";
import { isGoogleAiExcludedChannel } from "../../../lib/google-ai-channel";
import { instagramReplyWindow, localizeCommentText } from "../../../lib/inbox-comments";

/** The small channel mark on an avatar; email (orange envelope) and Instagram (pink camera) are outlines drawn inline so no stylesheet can fill them black. */
function ChannelDotIcon({ id }: { id: string }) {
  if (id === "instagram") {
    return (
      <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="#c0368a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="4" width="16" height="16" rx="4.8" />
        <circle cx="12" cy="12" r="3.6" />
        <circle cx="16.9" cy="7.1" r=".6" fill="#c0368a" />
      </svg>
    );
  }
  if (id === "email" || id === "gmail") {
    return (
      <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="#e8710a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="5" width="18" height="14" rx="2.2" />
        <path d="m4.2 6.8 7.8 6.1 7.8-6.1" />
      </svg>
    );
  }
  return <ChannelIcon id={id as Parameters<typeof ChannelIcon>[0]["id"]} />;
}

type InboxViewProps = {
  activeConversation: Conversation;
  tabsMode: "owner" | "supervisor" | "employee";
  assigneeOptions: string[];
  canChangeAssignee: boolean;
  canDeleteConversation: boolean;
  canDeleteAnyMessage: boolean;
  canReopenConversation: boolean;
  chatPanel: ChatPanel;
  composerMode: ComposerMode;
  counts: Record<ConversationFilter, number>;
  filter: ConversationFilter;
  message: string;
  mobileChatOpen: boolean;
  search: string;
  selectedTemplate: string;
  templates: MessageTemplate[];
  quickReplies: QuickReply[];
  currentUserName: string;
  selectedChannel: ConversationChannelFilter;
  tags: Tag[];
  visibleConversations: Conversation[];
  onChangeAssignee: (assignee: string) => void;
  /** Removes conversations from the escalated list without replying; only given to the owner and supervisors. */
  onDismissEscalation?: (conversationIds: string[]) => Promise<void>;
  /** Reminds the assigned employee to answer an escalated conversation; only given to the owner and supervisors. */
  onNudgeAssignee?: (conversationId: string) => Promise<void>;
  /** Applies an action to the selected conversations; only given to people who may assign. */
  onBulkAction?: (conversationIds: string[], action: { type: "assign"; assignee: string } | { type: "close" } | { type: "reopen" } | { type: "delete" }) => Promise<void>;
  onChangeChatPanel: (panel: ChatPanel) => void;
  onChangeComposerMode: (mode: ComposerMode) => void;
  onChangeFilter: (filter: ConversationFilter) => void;
  onChangeMessage: (message: string) => void;
  onChangeSearch: (search: string) => void;
  onChangeChannel: (channel: ConversationChannelFilter) => void;
  onChangeSelectedConversation: (conversationId: string) => void;
  onChangeSelectedTemplate: (templateName: string) => void;
  onChangeTags: (tags: string[]) => void | Promise<void>;
  onAssignConversation: (conversationId: string, assignee: string) => void | Promise<void>;
  onCloseConversation: () => void;
  onDeleteConversationById: (conversationId: string) => void | Promise<void>;
  onDeleteMessage: (messageId: string) => void;
  onMarkConversationUnread: (conversationId: string) => void | Promise<void>;
  onToggleConversationStatus: (conversationId: string) => void | Promise<void>;
  onSend: (event: FormEvent<HTMLFormElement>, replyToMessageId?: string) => void | Promise<void>;
  isSending?: boolean;
  /** Resolves to false when the attachment did not go out. */
  /** `onUploaded` hears how much of the file has gone up, from 0 to 1. */
  onSendAttachment: (attachment: MessageAttachment, onUploaded?: (share: number) => void) => void | boolean | Promise<void | boolean>;
  /** What is typed and not sent yet, per conversation. */
  drafts?: ConversationDrafts;
  /** The message the open conversation's reply quotes, "" for none. */
  replyTargetId: string;
  onChangeReplyTarget: (messageId: string) => void;
  /** Picked files and recordings held for review, each tied to the conversation it was made in. */
  heldAttachments: HeldAttachments<MessageAttachment>;
  onChangeHeldAttachments: Dispatch<SetStateAction<HeldAttachments<MessageAttachment>>>;
  onSendCommentReply: (messageId: string, text: string) => void | Promise<void>;
  onSendTemplate: (templateName?: string) => void | Promise<void>;
  onSetMobileChatOpen: (isOpen: boolean) => void;
  onOpenByPhone?: (phone: string, name?: string) => void | Promise<void>;
};

function readFileAsDataUrl(file: File | Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function getSupportedAudioMimeType() {
  const types = ["audio/mp4", "audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/ogg"];

  return types.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function getAudioFileName(mimeType: string) {
  if (mimeType.includes("mp4")) return `voice-${Date.now()}.m4a`;
  if (mimeType.includes("webm")) return `voice-${Date.now()}.webm`;
  if (mimeType.includes("ogg")) return `voice-${Date.now()}.ogg`;
  return `voice-${Date.now()}`;
}

const emojiCategories = [
  { id: "recent", icon: "◷", ar: "المستخدمة مؤخرًا", en: "Recently used", keywords: ["أخير", "متكرر", "recent", "frequent"], emojis: ["👍", "😀", "😂", "❤️", "🙏", "🎉", "😊", "🔥", "👏", "✨", "✅", "😍"] },
  { id: "smileys", icon: "☺", ar: "الوجوه والأشخاص", en: "Smileys & people", keywords: ["وجه", "ابتسامة", "ضحك", "حب", "قلب", "حزين", "غاضب", "يد", "شخص", "smile", "laugh", "love", "heart", "sad", "angry", "hand", "people"], emojis: ["😀", "😃", "😄", "😁", "😆", "😅", "😂", "🤣", "😊", "😇", "🙂", "🙃", "😉", "😍", "🥰", "😘", "😋", "😎", "🤩", "🥳", "😢", "😭", "😤", "😡", "🤔", "🙄", "😴", "🤗", "🤭", "🤫", "🤝", "👍", "👎", "👏", "🙌", "🙏", "💪", "👌"] },
  { id: "animals", icon: "🐶", ar: "الحيوانات والطبيعة", en: "Animals & nature", keywords: ["حيوان", "طبيعة", "ورد", "شمس", "نبات", "animal", "nature", "flower", "sun", "plant"], emojis: ["🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼", "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵", "🐔", "🐧", "🐦", "🦋", "🌸", "🌹", "🌿", "🌴", "🌞"] },
  { id: "food", icon: "🍔", ar: "الطعام والشراب", en: "Food & drink", keywords: ["طعام", "أكل", "شراب", "قهوة", "فاكهة", "هدية", "food", "drink", "coffee", "fruit", "gift"], emojis: ["🍏", "🍎", "🍋", "🍉", "🍇", "🍓", "🥭", "🍔", "🍟", "🍕", "🌭", "🍗", "🍣", "🍩", "🍪", "🎂", "🍫", "☕", "🧃", "🥤", "🍽️", "🥄", "🥳", "🎁"] },
  { id: "travel", icon: "🚗", ar: "السفر والأماكن", en: "Travel & places", keywords: ["سفر", "سيارة", "طائرة", "مكان", "منزل", "موقع", "وقت", "travel", "car", "plane", "place", "home", "location", "time"], emojis: ["🚗", "🚕", "🚌", "🚚", "🚑", "✈️", "🚀", "🚢", "🏠", "🏢", "🏨", "🏖️", "🏝️", "🗺️", "⏰", "📍", "🧭", "🌍"] },
  { id: "objects", icon: "💡", ar: "الأدوات والأشياء", en: "Objects", keywords: ["أداة", "جوال", "كمبيوتر", "هاتف", "بريد", "فاتورة", "مال", "فكرة", "نجمة", "object", "phone", "computer", "email", "invoice", "money", "idea", "star"], emojis: ["📱", "💻", "⌚", "📞", "💬", "📧", "📌", "📎", "📁", "📝", "📊", "📈", "💳", "🧾", "💰", "💡", "🔑", "🔔", "🎯", "✅", "⭐", "❤️", "🔥", "✨"] },
  { id: "symbols", icon: "⚑", ar: "الرموز", en: "Symbols", keywords: ["رمز", "صح", "خطأ", "تحذير", "سؤال", "لون", "أعلى", "أسفل", "قفل", "symbol", "check", "error", "warning", "question", "color", "up", "down", "lock"], emojis: ["✅", "❌", "⚠️", "❗", "❓", "💯", "🔴", "🟠", "🟢", "🔵", "⬆️", "⬇️", "↗️", "✔️", "➕", "➖", "🔒", "♻️"] }
] as const;

const RECENT_EMOJIS_STORAGE_KEY = "linkly:recent-emojis";

const conversationChannels: ConversationChannel[] = ["whatsapp", "instagram", "x", "facebook", "google_maps", "website", "telegram", "email", "tiktok", "sms"];

function getChannelLabel(conversation: Conversation, language: "ar" | "en") {
  return getChannelName(conversation.channel || "whatsapp", language);
}

function getWaitBadge(conversation: Conversation, language: "ar" | "en") {
  const since = waitingSince(conversation);
  if (!since) return null;

  const diffMinutes = Math.max(0, Math.floor((Date.now() - since) / 60000));
  const tier = diffMinutes >= 120 ? "overdue" : diffMinutes >= 15 ? "warning" : "fresh";
  const compactDuration = (() => {
    if (language === "en") {
      if (diffMinutes < 60) return `${diffMinutes}m`;
      if (diffMinutes < 1440) return `${Math.floor(diffMinutes / 60)}h`;
      return `${Math.floor(diffMinutes / 1440)}d`;
    }

    if (diffMinutes < 60) return `${diffMinutes} د`;
    if (diffMinutes < 1440) return `${Math.floor(diffMinutes / 60)} س`;

    const days = Math.floor(diffMinutes / 1440);
    if (days === 1) return "يوم";
    if (days === 2) return "يومان";
    if (days <= 10) return `${days} أيام`;
    return `${days} يومًا`;
  })();

  return {
    tier,
    label: compactDuration,
    ariaLabel: language === "en" ? `Waiting for a reply for ${compactDuration}` : `بانتظار الرد منذ ${compactDuration}`
  };
}

function getConversationLastTime(conversation: Conversation) {
  return conversation.lastMessageTime || conversation.messages.at(-1)?.time || "";
}

// Built once: creating a formatter costs far more than using it, and every card in the list needs several.
function buildListFormats(locale: string) {
  const riyadh = { timeZone: "Asia/Riyadh", numberingSystem: "latn", calendar: "gregory" };
  return {
    time: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", ...riyadh }),
    day: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", ...riyadh }),
    exact: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", ...riyadh }),
    relative: new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "long" })
  };
}
const listFormats = { ar: buildListFormats("ar-SA-u-nu-latn"), en: buildListFormats("en-US") };

function getRelativeConversationTime(isoDate: string | undefined, language: "ar" | "en") {
  if (!isoDate) return "";

  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((today - targetDay) / 86400000);
  const formats = listFormats[language];

  if (diffDays === 0) return formats.time.format(date);
  if (diffDays > 0 && diffDays < 365) {
    const relativeFormatter = formats.relative;
    if (diffDays < 7) return relativeFormatter.format(-diffDays, "day");
    if (diffDays < 30) return relativeFormatter.format(-Math.floor(diffDays / 7), "week");
    return relativeFormatter.format(-Math.floor(diffDays / 30), "month");
  }

  return formats.day.format(date);
}

function getConversationTimeLabel(isoDate: string | undefined, fallbackTime: string, language: "ar" | "en") {
  const time = isoDate ? getRelativeConversationTime(isoDate, language) : fallbackTime;

  if (!time) return "";
  return time;
}

function isInstagramCommentMessage(channel: ConversationChannel, text: string, direction: string) {
  return (channel === "instagram" || channel === "youtube" || channel === "linkedin" || channel === "tiktok") && direction === "in" && text.startsWith("تعليق:");
}

function getMessagePreview(text: string, t: (ar: string, en: string) => string) {
  const value = text.trim() || t("رسالة", "message");
  return value.length > 90 ? `${value.slice(0, 90)}...` : value;
}

function getSafeConversationPreview(text: string, t: (ar: string, en: string) => string) {
  const cleaned = formatEmailContent(text)
    .replace(/https?:\/\/\S+/gi, t("[رابط]", "[link]"))
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, (email) => {
      const domain = email.split("@")[1] || "";
      return domain ? `•••@${domain}` : "•••";
    })
    .replace(/(?:\+?\d[\d\s()-]{7,}\d)/g, (phone) => `${phone.slice(0, 2)}••••${phone.slice(-2)}`)
    .replace(/\s+/g, " ")
    .trim();

  const value = cleaned || t("رسالة بدون معاينة", "Message preview unavailable");
  return value.length > 150 ? `${value.slice(0, 150).trim()}…` : value;
}

type InboxPriority = "urgent" | "high" | "normal";
type SavedInboxView = {
  channel: ConversationChannelFilter;
  assignee: string;
  tag: string;
  priority: "all" | InboxPriority;
  date: "all" | "today" | "week" | "month";
  sort: "newest" | "oldest" | "waiting" | "priority";
};

function getConversationPriority(conversation: Conversation): InboxPriority {
  const wait = getWaitBadge(conversation, "en");
  if (wait?.tier === "overdue") return "urgent";
  if (wait?.tier === "warning" || (conversation.unread || 0) >= 3) return "high";
  return "normal";
}

function getActivityTimestamp(conversation: Conversation) {
  const value = conversation.lastMessageAt || conversation.lastActivityAt || conversation.firstMessageAt;
  const timestamp = value ? new Date(value).getTime() : 0;
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

// Email providers occasionally include transport metadata in the plain-text body.
// Keep the inbox focused on the actual message, including for records received
// before the email integration formatting was corrected.
function formatEmailContent(text: string) {
  return text
    .replace(/^-{2,}\s*Forwarded message\s*-{2,}[\s\S]*?^To:.*(?:\r?\n|$)/gim, "")
    .replace(/^[a-f0-9]{16,}$/gim, "")
    .replace(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/gim, "")
    .replace(/\bOn .{0,300}?\bwrote:[\s\S]*$/i, "")
    // Gmail's Arabic-locale quoted-reply header, e.g. "في أحد، ١٦ أغسطس،
    // ٢٠٢٦ في ١٠:٠٦ م، كتب Name <email>:" followed by the quoted text. Gmail
    // also phrases this as "...تمت كتابة ما يلي بواسطة Name <email>:" on some
    // accounts/versions - same header, different wording, so both are
    // matched or a real reply's quoted history leaks in as its own bubble.
    // \b doesn't work around Arabic letters in JS regex (they aren't \w),
    // so this omits it rather than silently failing to match.
    .replace(/في\s.{0,300}?(?:كتب|تمت كتابة ما يلي بواسطة)\s.{0,200}?<[^<>]+>\s*:[\s\S]*$/, "")
    .replace(/^>.*$/gm, "")
    // A sender that mislabels its full HTML/MIME source as plain text (or
    // whose html-to-text conversion missed a <style> block) leaks raw
    // CSS/markup straight into the conversation - strip the tag content
    // itself, not just markup. Runs last so it can't eat the "<email>"
    // marker the Gmail quoted-reply match above depends on.
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type ConversationCardProps = {
  conversation: Conversation;
  active: boolean;
  picked: boolean;
  selecting: boolean;
  canPick: boolean;
  canDismiss: boolean;
  /** A file or recording waiting to be sent, and typed text not sent yet; never given for the open conversation. */
  held?: HeldAttachments<MessageAttachment>[string];
  draft: string;
  tabsMode: InboxViewProps["tabsMode"];
  currentUserName: string;
  workspace: WorkspaceState | null;
  /** Not read: its new value each minute redraws the card, so the waiting and last-message times move on. */
  minute: number;
  /** A ref, so the card always calls the latest handlers without being redrawn for them. */
  handlers: RefObject<{ open: (conversationId: string) => void; dismiss: (conversationId: string) => void } | null>;
  onOpenMenu: (menu: { conversationId: string; x: number; y: number }) => void;
  onSelect: Dispatch<SetStateAction<string[]>>;
};

/** One conversation in the list. Memoised: typing a message redraws the inbox on every key, and none of the cards change. */
const ConversationCard = memo(function ConversationCard({ conversation, active, picked, selecting, canPick, canDismiss, held, draft, tabsMode, currentUserName, workspace, handlers, onOpenMenu, onSelect }: ConversationCardProps) {
  const { t, language } = useLanguage();
  const priority = getConversationPriority(conversation);
  const safePreview = isDeletedMessageText(conversation.lastMessage) ? t("تم حذف هذه الرسالة", "This message was deleted") : getSafeConversationPreview(localizeCommentText(conversation.channel, conversation.lastMessage, language), t);
  // Distinguishes an employee/bot reply from the customer's own
  // message in the list preview, matching the convention of
  // showing "You: ..." for the side that sent the last message.
  const previewWithDirection = conversation.lastMessageDirection === "out" ? `${t("أنت", "You")}: ${safePreview}` : safePreview;
  const timeSource = conversation.lastMessageAt || conversation.lastActivityAt;
  const exactDate = timeSource ? new Date(timeSource) : null;
  const exactTime = exactDate && !Number.isNaN(exactDate.getTime()) ? listFormats[language].exact.format(exactDate) : "";
  const lastTimeLabel = getConversationTimeLabel(timeSource, getConversationLastTime(conversation), language);
  const waitBadge = getWaitBadge(conversation, language);
  return (
  <div className={`conversation-row ${picked ? "picked" : ""}`}>
  <button
    className={`conversation-card channel-${conversation.channel || "whatsapp"} priority-${priority} ${conversation.unread ? "unread" : "read"} ${active ? "active" : ""} ${selecting && picked ? "picked" : ""}`}
    type="button"
    aria-current={!selecting && active ? "true" : undefined}
    aria-label={`${conversation.customer}، ${getChannelLabel(conversation, language)}، ${statusLabel(conversation.status, language)}${conversation.unread ? `، ${conversation.unread} ${t("غير مقروء", "unread")}` : ""}`}
    onContextMenu={(event) => {
      event.preventDefault();
      onOpenMenu({
        conversationId: conversation.id,
        x: Math.max(12, Math.min(event.clientX, window.innerWidth - 252)),
        y: Math.max(12, Math.min(event.clientY, window.innerHeight - 360))
      });
    }}
    onClick={() => {
      if (selecting) {
        onSelect((current) => (current.includes(conversation.id) ? current.filter((id) => id !== conversation.id) : [...current, conversation.id]));
        return;
      }
      handlers.current?.open(conversation.id);
    }}
  >
    <span className="avatar-wrap">
      <span className="avatar">{conversation.initial}</span>
      <em className={`channel-dot ${conversation.channel || "whatsapp"}`} title={getChannelLabel(conversation, language)}><ChannelDotIcon id={conversation.channel || "whatsapp"} /></em>
    </span>
    <span className="conversation-copy">
      <span className="conversation-card-title"><b>{conversation.customer}</b></span>
      {held ? (
        <small className="conversation-draft"><em>{t("مرفق لم يُرسل:", "Unsent attachment:")}</em> <bdi>{held.attachment.type === "audio" ? t("تسجيل صوتي", "Voice recording") : held.attachment.name}</bdi></small>
      ) : draft.trim() ? (
        <small className="conversation-draft" title={draft}><em>{t("مسودة:", "Draft:")}</em> {draft}</small>
      ) : <small title={previewWithDirection}>{previewWithDirection}</small>}
      {(() => {
        // Your own name on your own conversations says nothing; a colleague's name does.
        const assignedTo = tabsMode !== "employee" && conversation.assignee && conversation.assignee !== "بدون موظف" && conversation.assignee !== currentUserName ? conversation.assignee : "";
        // Multi-project accounts: the project (in the combined view) and the platform the customer came from.
        const projectChip = workspace?.scope === "all" && conversation.projectName ? <em className="project-chip" style={{ background: conversation.projectColor || "#178a82" }}>{conversation.projectName}</em> : null;
        const platformChip = workspace ? <em className="platform-chip">{conversation.adPlatform && conversation.adPlatform !== "unknown" ? ({ meta: "Meta", tiktok: "TikTok", snapchat: "Snapchat", google: "Google" } as Record<string, string>)[conversation.adPlatform] : getChannelLabel(conversation, language)}</em> : null;
        return conversation.tags.length || priority !== "normal" || assignedTo || projectChip ? <span className="conversation-card-foot">{projectChip}{platformChip}{assignedTo ? <em className="assignee-chip" title={t("المسند إليه", "Assigned to")}>{assignedTo}</em> : null}{priority !== "normal" ? <em className={`priority-pill ${priority}`}>{priority === "urgent" ? t("عاجلة", "Urgent") : t("مرتفعة", "High")}</em> : null}{conversation.tags.slice(0, 2).map((tag) => <em key={tag} className="tag-chip">{tag}</em>)}</span> : null;
      })()}
    </span>
    <span className="conversation-meta">
      {conversation.unread ? <strong>{conversation.unread}</strong> : null}
      {waitBadge ? (
        <span className={`wait-badge tier-${waitBadge.tier}`} title={waitBadge.ariaLabel} aria-label={waitBadge.ariaLabel}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 7v5l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>
          {waitBadge.label}
        </span>
      ) : null}
      {!waitBadge && lastTimeLabel ? (
        <time className="conversation-last-time" dateTime={exactTime ? exactDate?.toISOString() : undefined} title={exactTime ? `${t("آخر رسالة", "Last message")}: ${exactTime}` : t("وقت آخر رسالة", "Last message time")}>
          {lastTimeLabel}
        </time>
      ) : null}
    </span>
  </button>
    {canDismiss ? (
      <button type="button" className="dismiss-escalation" aria-label={t(`إزالة ${conversation.customer} من التصعيد`, `Remove ${conversation.customer} from the escalated list`)} onClick={() => handlers.current?.dismiss(conversation.id)}>
        {t("إزالة من التصعيد", "Remove from escalated")}
      </button>
    ) : null}
    {canPick ? (
      <input
        className="pick-check"
        type="checkbox"
        checked={picked}
        aria-label={t(`تحديد ${conversation.customer}`, `Select ${conversation.customer}`)}
        onChange={() => onSelect((current) => (current.includes(conversation.id) ? current.filter((id) => id !== conversation.id) : [...current, conversation.id]))}
      />
    ) : null}
  </div>
  );
});

export default function InboxView({
  activeConversation,
  tabsMode,
  assigneeOptions,
  canChangeAssignee,
  canDeleteConversation,
  canDeleteAnyMessage,
  canReopenConversation,
  chatPanel,
  composerMode,
  counts,
  onOpenByPhone,
  filter,
  message,
  mobileChatOpen,
  search,
  selectedTemplate,
  templates,
  quickReplies,
  currentUserName,
  selectedChannel,
  tags,
  visibleConversations,
  onChangeAssignee,
  onBulkAction,
  onDismissEscalation,
  onNudgeAssignee,
  onChangeChatPanel,
  onChangeComposerMode,
  onChangeFilter,
  onChangeMessage,
  onChangeSearch,
  onChangeChannel,
  onChangeSelectedConversation,
  onChangeSelectedTemplate,
  onChangeTags,
  onAssignConversation,
  onCloseConversation,
  onDeleteConversationById,
  onDeleteMessage,
  onMarkConversationUnread,
  onToggleConversationStatus,
  onSend,
  drafts,
  replyTargetId,
  onChangeReplyTarget,
  heldAttachments,
  onChangeHeldAttachments: setHeldAttachments,
  isSending = false,
  onSendAttachment,
  onSendCommentReply,
  onSendTemplate,
  onSetMobileChatOpen
}: InboxViewProps) {
  const workspaces = useWorkspaces();
  const [otherProjectStaff, setOtherProjectStaff] = useState<WorkspaceAssignee[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  // Selecting several conversations to assign them together.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selecting = Boolean(onBulkAction) && selectedIds.length > 0;
  const [bulkAssignee, setBulkAssignee] = useState("");
  const [bulkAction, setBulkAction] = useState<"assign" | "close" | "reopen" | "delete">("assign");
  const [bulkBusy, setBulkBusy] = useState(false);
  // The template picker opened by hand (it opens by itself once the 24-hour reply window has ended).
  const [templatePanelFor, setTemplatePanelFor] = useState("");
  const templatePanelOpen = Boolean(activeConversation.id) && templatePanelFor === activeConversation.id;
  const setTemplatePanelOpen = (open: boolean) => setTemplatePanelFor(open ? activeConversation.id : "");
  const workspacesOn = Boolean(workspaces.state);
  useEffect(() => {
    if (!workspacesOn) return;
    let cancelled = false;
    void workspaces.loadAssignees().then((rows) => { if (!cancelled) setOtherProjectStaff(rows.filter((row) => !row.ownProject)); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspacesOn]);
  // A car showroom follows each request on its own, in place of the single sales status of the chat.
  const isCarShowroom = usePlanAccess().access.activity === "cars";
  const { t, language } = useLanguage();
  // The conversation's images and files, in order, for the media viewer (opened from any of them).
  const viewerItems = useMemo(() => activeConversation.messages
    .filter((message) => message.attachment && message.attachment.type !== "audio" && message.attachment.type !== "video" && !isDeletedMessageText(message.text))
    .map((message) => ({ id: message.id, url: message.attachment!.url, name: message.attachment!.name, type: message.attachment!.type as ViewerItem["type"], mimeType: message.attachment!.mimeType })), [activeConversation.messages]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const openViewer = (messageId: string) => setViewerIndex(Math.max(0, viewerItems.findIndex((entry) => entry.id === messageId)));
  const imageInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const emojiSearchInputRef = useRef<HTMLInputElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1280px)");
    const sync = () => setWide(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  const [aiEnabled, setAiEnabled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/ai/settings", { signal: controller.signal })
      .then((response) => response.json())
      .then((body) => { if (body?.ok) setAiEnabled(Boolean(body.data?.settings?.enabled)); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  const [plusOpen, setPlusOpen] = useState(false);
  const plusRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!plusOpen) return;
    const close = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      // Pickers (emoji, selects) can render outside the menu: clicking inside them must not close it.
      if (target.closest?.(".custom-select-list, .emoji-picker")) return;
      if (plusRef.current && !plusRef.current.contains(target)) setPlusOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [plusOpen]);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatPhone, setNewChatPhone] = useState("");
  const [newChatName, setNewChatName] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const [recording, setRecording] = useState<ActiveRecording | null>(null);
  const isRecording = recording !== null;
  const [isAiSuggesting, setIsAiSuggesting] = useState(false);
  const [aiOperation, setAiOperation] = useState<AiOperation>("reply");
  const [aiFeedback, setAiFeedback] = useState("");
  const [aiFeedbackConversationId, setAiFeedbackConversationId] = useState("");
  const [transcribingMessageId, setTranscribingMessageId] = useState("");
  const [transcripts, setTranscripts] = useState<Record<string, string>>({});
  const [transcribeErrors, setTranscribeErrors] = useState<Record<string, string>>({});
  const aiRequest = useRef<AbortController | null>(null);
  useEffect(() => () => { aiRequest.current?.abort(); }, [activeConversation.id]);
  // Opt-in (per browser): draft a reply into the empty composer when the customer spoke last.
  // Each AI request spends the workspace's AI quota, so this stays off until an employee switches it on.
  const [autoDraft, setAutoDraft] = useState(false);
  const autoDraftTried = useRef(new Set<string>());
  useEffect(() => { try { setAutoDraft(localStorage.getItem("linkly-ai-autodraft") === "1"); } catch { /* storage unavailable */ } }, []);
  function toggleAutoDraft(on: boolean) {
    setAutoDraft(on);
    try { localStorage.setItem("linkly-ai-autodraft", on ? "1" : "0"); } catch { /* storage unavailable */ }
  }
  const aiOperationLabels: Record<AiOperation, { ar: string; en: string }> = {
    reply: { ar: "اقتراح رد", en: "Suggest reply" },
    rewrite: { ar: "إعادة صياغة المسودة", en: "Rewrite draft" },
    correct: { ar: "تصحيح المسودة", en: "Correct draft" },
    translate: { ar: "ترجمة المسودة للإنجليزية", en: "Translate draft to Arabic" },
    classify: { ar: "تصنيف المحادثة", en: "Classify conversation" },
    analyze: { ar: "", en: "" },
    summarize: { ar: "تلخيص المحادثة", en: "Summarize conversation" },
    sentiment: { ar: "تحليل المشاعر", en: "Analyze sentiment" },
    next_step: { ar: "الخطوة التالية", en: "Next step" },
    // Not a composer drafting operation - triggered per audio message via
    // its own "Transcribe to text" button, not this dropdown.
    transcribe: { ar: "", en: "" }
  };
  const aiOperationOptions = useMemo(
    () => aiOperations.filter((operation) => operation !== "transcribe" && operation !== "classify" && operation !== "analyze").map((operation) => ({ value: operation, label: t(aiOperationLabels[operation].ar, aiOperationLabels[operation].en) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [language]
  );
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);
  const [emojiCategoryId, setEmojiCategoryId] = useState("recent");
  const [emojiSearch, setEmojiSearch] = useState("");
  const [recentEmojis, setRecentEmojis] = useState<string[]>([...emojiCategories[0].emojis]);
  const [conversationMenu, setConversationMenu] = useState<{ conversationId: string; x: number; y: number } | null>(null);
  const conversationMenuRef = useRef<HTMLDivElement | null>(null);
  const [messageMenu, setMessageMenu] = useState<{ messageId: string; x: number; y: number; link?: string } | null>(null);
  const [commentReplyTarget, setCommentReplyTarget] = useState<string>("");
  const [commentReplyText, setCommentReplyText] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [moreTabsOpen, setMoreTabsOpen] = useState(false);
  const moreTabsRef = useRef<HTMLDivElement | null>(null);
  const [moreTabsPos, setMoreTabsPos] = useState<CSSProperties>({});

  // The states menu closes on a click anywhere else or on Escape.
  useEffect(() => {
    if (!moreTabsOpen) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !moreTabsRef.current?.contains(event.target as Node)) setMoreTabsOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [moreTabsOpen]);
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState<"all" | InboxPriority>("all");
  const [dateFilter, setDateFilter] = useState<"all" | "today" | "week" | "month">("all");
  const [sortMode, setSortMode] = useState<"newest" | "oldest" | "waiting" | "priority">("newest");
  const [listLimit, setListLimit] = useState(60);
  const [savedView, setSavedView] = useState<SavedInboxView | null>(null);
  const [filterReferenceTime, setFilterReferenceTime] = useState(() => Date.now());
  // The built-in "open the chat" greeting (lib/opener-template.ts) is offered first and under a friendly name.
  const reopenTemplates = templates
    .filter((template) => template.status === "معتمد")
    .sort((a, b) => Number(b.name === "linkly_open_chat") - Number(a.name === "linkly_open_chat"));
  const openerPending = templates.some((template) => template.name === "linkly_open_chat" && template.status !== "معتمد");
  const reopenTemplateLabel = (name: string) => (name === "linkly_open_chat" ? t("رسالة ترحيب لفتح المحادثة", "Welcome message to open the chat") : name);
  const normalizeReplyKey = (value: string) => value
    .toLocaleLowerCase(language === "ar" ? "ar" : "en")
    .replace(/^\//, "")
    .replace(/[\s_-]+/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
  // Only maps a quick reply to a template that actually matches its
  // shortcut/text - falling back to "whatever's selected" or "the first
  // approved template" (as this used to) would silently send unrelated
  // content to the customer with no warning that it differs from what
  // the team member clicked.
  const templateForQuickReply = (reply: QuickReply) => {
    const shortcutKey = normalizeReplyKey(reply.shortcut);
    const textKey = normalizeReplyKey(reply.text);
    return reopenTemplates.find((template) => {
      const nameKey = normalizeReplyKey(template.name);
      const messageKey = normalizeReplyKey(template.message);
      return nameKey === shortcutKey || messageKey === textKey;
    });
  };
  const isClosed = activeConversation.status === "closed";
  const hasActiveConversation = Boolean(activeConversation.id);
  const googleAiDisabled = isGoogleAiExcludedChannel(activeConversation.channel);
  // A private note isn't sent to the customer, so it isn't subject to
  // WhatsApp's 24h reply window the way a regular reply is - only gate the
  // composer on the window when the team member is actually replying.
  const isComposerDisabled = !hasActiveConversation || isClosed || (composerMode === "reply" && activeConversation.windowExpired);
  const lastInboundAt = activeConversation.messages
    .filter((item) => item.direction === "in" && item.createdAt)
    .map((item) => new Date(item.createdAt as string).getTime())
    .filter(Number.isFinite)
    .sort((first, second) => second - first)[0];
  const replyWindowAgeHours = lastInboundAt ? Math.max(24, Math.floor((filterReferenceTime - lastInboundAt) / 3_600_000)) : null;
  // The window is about direct messages: a thread holding only comments is answered under the comment itself.
  const instagramWindow =
    activeConversation.channel === "instagram" && activeConversation.messages.some((item) => item.direction === "in" && !isInstagramCommentMessage("instagram", item.text, item.direction))
      ? instagramReplyWindow(lastInboundAt, filterReferenceTime)
      : "standard";
  const latestFailedMessage = [...activeConversation.messages]
    .reverse()
    .find((item) => item.direction === "out" && item.deliveryStatus === "failed");
  const quickReplyMatch = message.match(/(?:^|\s)(\/[^\s]*)$/);
  const quickReplyQuery = quickReplyMatch?.[1]?.toLowerCase() || "";
  const quickReplySuggestions = quickReplyQuery
    ? quickReplies
        .filter((reply) =>
          reply.shortcut.toLowerCase().startsWith(quickReplyQuery) ||
          reply.text.toLowerCase().includes(quickReplyQuery.slice(1))
        )
        .slice(0, 6)
    : [];
  const shouldShowQuickReplySuggestions = !isComposerDisabled && Boolean(quickReplyQuery) && quickReplySuggestions.length > 0;
  const activeEmojiCategory = emojiCategories.find((category) => category.id === emojiCategoryId) || emojiCategories[0];
  const emojiSearchQuery = emojiSearch.trim().toLocaleLowerCase(language === "ar" ? "ar" : "en");
  const visibleEmojis = useMemo(() => {
    if (!emojiSearchQuery) return emojiCategoryId === "recent" ? recentEmojis : [...activeEmojiCategory.emojis];

    const matchingCategories = emojiCategories.filter((category) =>
      category.ar.toLocaleLowerCase("ar").includes(emojiSearchQuery) ||
      category.en.toLocaleLowerCase("en").includes(emojiSearchQuery) ||
      category.keywords.some((keyword) => keyword.toLocaleLowerCase().includes(emojiSearchQuery)) ||
      category.emojis.some((emoji) => emoji.includes(emojiSearchQuery))
    );

    return matchingCategories
      .flatMap((category) => category.id === "recent" ? recentEmojis : [...category.emojis])
      .filter((emoji, index, list) => list.indexOf(emoji) === index);
  }, [activeEmojiCategory.emojis, emojiCategoryId, emojiSearchQuery, recentEmojis]);
  const canToggleConversation = hasActiveConversation && (!isClosed || canReopenConversation);
  const availableTags = tags.filter((tag) => !activeConversation.tags.includes(tag.name));
  const contextConversation = conversationMenu
    ? visibleConversations.find((conversation) => conversation.id === conversationMenu.conversationId)
    : null;
  const contextMessage = messageMenu
    ? activeConversation.messages.find((item) => item.id === messageMenu.messageId)
    : null;
  const replyTarget = replyTargetId
    ? activeConversation.messages.find((item) => item.id === replyTargetId)
    : null;
  const activeAdvancedFilterCount = [selectedChannel !== "all", assigneeFilter !== "all", tagFilter !== "all", priorityFilter !== "all", dateFilter !== "all"].filter(Boolean).length;
  const dataLoading = useDataLoading();
  const displayedConversations = useMemo(() => {
    const priorityRank: Record<InboxPriority, number> = { urgent: 3, high: 2, normal: 1 };
    const filtered = visibleConversations.filter((conversation) => {
      if (assigneeFilter !== "all" && conversation.assignee !== assigneeFilter) return false;
      if (tagFilter !== "all" && !conversation.tags.includes(tagFilter)) return false;
      if (priorityFilter !== "all" && getConversationPriority(conversation) !== priorityFilter) return false;
      if (dateFilter !== "all") {
        const timestamp = getActivityTimestamp(conversation);
        const maxAge = dateFilter === "today" ? 86400000 : dateFilter === "week" ? 7 * 86400000 : 30 * 86400000;
        if (!timestamp || filterReferenceTime - timestamp > maxAge) return false;
      }
      return true;
    });

    return filtered.sort((first, second) => {
      if (sortMode === "oldest") return getActivityTimestamp(first) - getActivityTimestamp(second);
      if (sortMode === "priority") return priorityRank[getConversationPriority(second)] - priorityRank[getConversationPriority(first)] || getActivityTimestamp(second) - getActivityTimestamp(first);
      if (sortMode === "waiting") return byLongestWaiting(first, second, (a, b) => getActivityTimestamp(b) - getActivityTimestamp(a));
      return getActivityTimestamp(second) - getActivityTimestamp(first);
    });
  }, [assigneeFilter, dateFilter, filterReferenceTime, priorityFilter, sortMode, tagFilter, visibleConversations]);
  const pagedConversations = displayedConversations.slice(0, listLimit);
  const waitingConversations = useMemo(() => displayedConversations.filter((conversation) => waitingSince(conversation)).sort((a, b) => waitingSince(a) - waitingSince(b)), [displayedConversations]);
  const longestWaiting = waitingConversations[0];
  const cardHandlers = useRef<ConversationCardProps["handlers"]["current"]>(null);
  useLayoutEffect(() => {
    cardHandlers.current = {
      open: (conversationId) => { onChangeSelectedConversation(conversationId); onChangeChatPanel("chat"); onSetMobileChatOpen(true); },
      dismiss: (conversationId) => { void onDismissEscalation?.([conversationId]); }
    };
  });

  useEffect(() => {
    const timer = window.setInterval(() => setFilterReferenceTime(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setListLimit(60);
  }, [assigneeFilter, dateFilter, filter, priorityFilter, search, selectedChannel, sortMode, tagFilter]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem("linkly:inbox-saved-view");
      if (stored) setSavedView(JSON.parse(stored) as SavedInboxView);
    } catch {
      // A blocked or malformed local preference should never block the inbox.
    }
  }, []);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(RECENT_EMOJIS_STORAGE_KEY);
      if (!stored) return;
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((emoji): emoji is string => typeof emoji === "string" && emoji.length > 0).slice(0, 24);
        if (valid.length) setRecentEmojis(valid);
      }
    } catch {
      // Emoji selection remains available when browser storage is blocked.
    }
  }, []);

  useEffect(() => {
    if (!isEmojiPickerOpen) return;

    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!emojiPickerRef.current?.contains(event.target as Node)) setIsEmojiPickerOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsEmojiPickerOpen(false);
        messageInputRef.current?.focus();
      }
    };

    window.addEventListener("pointerdown", closeOnOutsidePress);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutsidePress);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [isEmojiPickerOpen]);

  useEffect(() => {
    setIsEmojiPickerOpen(false);
  }, [activeConversation.id, isComposerDisabled]);

  useEffect(() => {
    const handleInboxShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable='true']")) return;
      // Browser shortcuts (Ctrl+U, Cmd+K...) are not ours, and a dialog keeps its own keys.
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || target?.closest("[role='dialog'], [role='alertdialog'], [role='menu']")) return;
      // Arrow keys move through conversations only from the list; elsewhere they scroll the page or the thread.
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !target?.closest(".conversation-list")) return;

      if (event.key === "/") {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      const currentIndex = pagedConversations.findIndex((conversation) => conversation.id === activeConversation.id);
      if ((event.key.toLowerCase() === "j" || event.key === "ArrowDown") && pagedConversations.length) {
        event.preventDefault();
        const next = pagedConversations[Math.min(pagedConversations.length - 1, Math.max(0, currentIndex + 1))];
        if (next) onChangeSelectedConversation(next.id);
      } else if ((event.key.toLowerCase() === "k" || event.key === "ArrowUp") && pagedConversations.length) {
        event.preventDefault();
        const previous = pagedConversations[Math.max(0, currentIndex <= 0 ? 0 : currentIndex - 1)];
        if (previous) onChangeSelectedConversation(previous.id);
      } else if (event.key.toLowerCase() === "u" && activeConversation.id) {
        event.preventDefault();
        void onMarkConversationUnread(activeConversation.id);
      } else if (event.key.toLowerCase() === "e" && activeConversation.id) {
        event.preventDefault();
        void onToggleConversationStatus(activeConversation.id);
      }
    };

    window.addEventListener("keydown", handleInboxShortcut);
    return () => window.removeEventListener("keydown", handleInboxShortcut);
  }, [activeConversation.id, onChangeSelectedConversation, onMarkConversationUnread, onToggleConversationStatus, pagedConversations]);

  function resetAdvancedFilters() {
    setAssigneeFilter("all");
    setTagFilter("all");
    setPriorityFilter("all");
    setDateFilter("all");
    setSortMode("newest");
    onChangeChannel("all");
  }

  function saveCurrentView() {
    const nextView: SavedInboxView = { channel: selectedChannel, assignee: assigneeFilter, tag: tagFilter, priority: priorityFilter, date: dateFilter, sort: sortMode };
    setSavedView(nextView);
    try {
      window.localStorage.setItem("linkly:inbox-saved-view", JSON.stringify(nextView));
    } catch {
      // Keep the current session useful even if browser storage is unavailable.
    }
  }

  function applySavedView() {
    if (!savedView) return;
    onChangeChannel(savedView.channel);
    setAssigneeFilter(savedView.assignee);
    setTagFilter(savedView.tag);
    setPriorityFilter(savedView.priority);
    setDateFilter(savedView.date);
    setSortMode(savedView.sort);
  }

  const newestMessage = activeConversation.messages[activeConversation.messages.length - 1];
  const chatScroll = useChatScroll(messagesContainerRef, {
    conversationId: activeConversation.id,
    count: activeConversation.messages.length,
    newestId: newestMessage?.id ?? "",
    lastIsMine: Boolean(newestMessage && newestMessage.direction !== "in" && newestMessage.author === currentUserName),
    view: `${chatPanel}:${mobileChatOpen}:${wide}`
  });
  useAutoGrow(messageInputRef, message, `${activeConversation.id}:${composerMode}:${chatPanel}`, chatScroll.followLatest);

  useEffect(() => {
    if (!conversationMenu) return;

    const closeMenu = () => setConversationMenu(null);
    // Scrolling *inside* the menu itself (now that it can scroll internally
    // when it's taller than the remaining viewport space) still dispatches
    // a "scroll" event that reaches this window-level capture listener, so
    // without this check any scroll to reach items further down closed the
    // menu before you could read them.
    const closeOnOutsideScroll = (event: Event) => {
      if (conversationMenuRef.current?.contains(event.target as Node)) return;
      closeMenu();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };

    window.addEventListener("click", closeMenu);
    window.addEventListener("scroll", closeOnOutsideScroll, true);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("scroll", closeOnOutsideScroll, true);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [conversationMenu]);

  useEffect(() => {
    if (!messageMenu) return;

    const closeMenu = () => setMessageMenu(null);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };

    window.addEventListener("click", closeMenu);
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("scroll", closeMenu, true);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [messageMenu]);

  const heldHere = heldAttachments[activeConversation.id];
  // One attachment waits per conversation, so a recording and a picked file never compete for the place.
  const recordingHere = recording?.conversationId === activeConversation.id;
  const recordingDiscarded = useRef(false);
  const attachmentFocusRequest = useRef<MessageAttachment | null>(null);
  const composerFocusRequest = useRef(false);
  /** The conversation open right now, for results that arrive after the reader has moved on. */
  const openConversationId = useRef(activeConversation.id);
  useEffect(() => { openConversationId.current = activeConversation.id; }, [activeConversation.id]);

  // When a review or recording bar closes under the focus, the message box takes it instead of the page.
  useEffect(() => {
    if (!composerFocusRequest.current) return;
    composerFocusRequest.current = false;
    if (document.activeElement === document.body) messageInputRef.current?.focus();
  }, [heldAttachments, recording]);

  function reviewAttachment(conversationId: string, attachment: MessageAttachment) {
    setPlusOpen(false);
    if (conversationId === openConversationId.current) attachmentFocusRequest.current = attachment;
    setHeldAttachments((held) => holdAttachment(held, conversationId, attachment));
  }

  function cancelPendingAttachment(attachment: MessageAttachment) {
    composerFocusRequest.current = true;
    setHeldAttachments((held) => releaseAttachment(held, activeConversation.id, attachment));
  }

  async function sendPendingAttachment() {
    const conversationId = activeConversation.id;
    if (!heldHere || heldHere.sending) return;
    const { attachment } = heldHere;
    setHeldAttachments((held) => setAttachmentSending(held, conversationId, attachment, true));
    let sent = false;
    try {
      sent = (await onSendAttachment(attachment, (share) => setHeldAttachments((held) => setAttachmentUploaded(held, conversationId, attachment, share)))) !== false;
    } finally {
      if (sent && openConversationId.current === conversationId) composerFocusRequest.current = true;
      setHeldAttachments((held) => settleAttachment(held, conversationId, attachment, sent));
    }
  }

  function stopRecording(discard: boolean) {
    recordingDiscarded.current = discard;
    // Nothing opens here to take the focus when the recording is dropped or belongs to another conversation.
    if (discard || recording?.conversationId !== activeConversation.id) composerFocusRequest.current = true;
    mediaRecorderRef.current?.stop();
  }

  // Leaving the inbox takes the Stop button with it: stop here, which frees the microphone and keeps the recording for review.
  const inboxOpen = useRef(true);
  useEffect(() => {
    inboxOpen.current = true;
    return () => {
      inboxOpen.current = false;
      if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
    };
  }, []);

  function putBackFailedMessage(text: string) {
    const next = restoreFailedText({ text: message, mode: composerMode }, text);
    if (next === null) {
      notify(t("أرسل ملاحظتك الخاصة أو امسحها أولًا، ثم أعد كتابة الرسالة.", "Send or clear your private note first, then put the message back."), "info");
      return;
    }
    onChangeComposerMode("reply");
    onChangeMessage(next);
    window.setTimeout(() => messageInputRef.current?.focus(), 0);
  }

  /** Refuses a file over the chat limit before it is read, rather than after a long upload. */
  function refuseOversizedFile(event: ChangeEvent<HTMLInputElement>, type: "image" | "document", file: File) {
    if (!isChatAttachmentTooLarge(type, file.size)) return false;
    notify(chatAttachmentTooLargeMessage(type, language === "en" ? "en" : "ar"), "error");
    event.target.value = "";
    return true;
  }

  async function handleImageChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (refuseOversizedFile(event, "image", file)) return;

    const dataUrl = await readFileAsDataUrl(file).catch(() => "");
    if (!dataUrl) {
      notify(t("تعذر قراءة الصورة.", "Could not read the image."), "error");
      event.target.value = "";
      return;
    }

    reviewAttachment(activeConversation.id, {
      type: "image",
      url: dataUrl,
      name: file.name,
      mimeType: file.type
    });
    event.target.value = "";
  }

  async function handleDocumentChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (refuseOversizedFile(event, "document", file)) return;

    const dataUrl = await readFileAsDataUrl(file).catch(() => "");
    if (!dataUrl) {
      notify(t("تعذر قراءة المستند.", "Could not read the document."), "error");
      event.target.value = "";
      return;
    }

    reviewAttachment(activeConversation.id, {
      type: "document",
      url: dataUrl,
      name: file.name,
      mimeType: file.type || "application/octet-stream"
    });
    event.target.value = "";
  }

  async function handleSuggestReply() {
    if (!activeConversation.id || isAiSuggesting || googleAiDisabled) return;
    setIsAiSuggesting(true);
    setAiFeedback("");
    setAiFeedbackConversationId(activeConversation.id);
    const controller = new AbortController();
    aiRequest.current = controller;
    try {
      const response = await fetch(`/api/conversations/${activeConversation.id}/suggest-reply`, {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: aiOperation === "translate" ? (language === "ar" ? "en" : "ar") : language, operation: aiOperation, draft: message })
      });
      const result = await response.json().catch(() => null) as { ok?: boolean; data?: { suggestion: string | null; reason?: string } } | null;
      if (controller.signal.aborted) return;
      if (result?.data?.reason === "usage_limit") {
        setAiFeedback(t("تم بلوغ حد استخدام AI. راجع مالك الحساب.", "AI usage limit reached. Contact your workspace owner."));
        return;
      }
      if (["not_configured", "managed_not_ready", "key_unavailable"].includes(result?.data?.reason || "")) {
        setAiFeedback(t("إعداد اتصال مساعد AI غير مكتمل. راجع مالك الحساب أو إدارة المنصة.", "AI connection setup is incomplete. Contact your owner or platform administrator."));
        return;
      }
      if (result?.data?.reason === "budget_limit") {
        setAiFeedback(t("تم بلوغ حد ميزانية المساعد المُدار لهذا الشهر. لم يُرسل أي رد؛ راجع إدارة المنصة.", "Managed AI has reached its monthly budget allowance. No reply was sent; contact the platform administrator."));
        return;
      }
      if (result?.data?.reason === "draft_too_long") {
        setAiFeedback(t("المسودة تتجاوز حد المساعد الاقتصادي. اختصرها أو قسّمها قبل طلب المساعدة.", "The draft exceeds the economy assistant limit. Shorten or split it before requesting help."));
        return;
      }
      if (result?.data?.reason === "disabled") {
        setAiFeedback(t("مساعد AI معطّل. يمكن لمالك الحساب تفعيله من إعدادات AI.", "AI is disabled. Your owner can enable it in AI settings."));
        return;
      }
      if (result?.data?.reason === "plan_upgrade_required") {
        setAiFeedback(t("المساعد المُدار غير مشمول في باقة الحساب الحالية. راجع مالك الحساب.", "Managed AI is not included in your current plan. Contact your owner."));
        return;
      }
      if (result?.data?.reason === "provider_unavailable") {
        setAiFeedback(t("خادم المساعد مشغول أو غير متاح. لم يُرسل أي رد للعميل؛ حاول لاحقاً.", "The AI server is busy or unavailable. No reply was sent to the customer; try again later."));
        return;
      }
      if (response.ok && result?.ok && result.data?.suggestion) {
        if (["summarize", "sentiment", "next_step"].includes(aiOperation)) setAiFeedback(result.data.suggestion);
        else onChangeMessage(result.data.suggestion);
      } else {
        setAiFeedback(t("تعذر توليد اقتراح. تحقق من تفعيل AI والمفتاح، واكتب مسودة للتصحيح أو الترجمة.", "Couldn't generate a suggestion. Check AI settings; rewriting and translation require a draft."));
      }
    } catch {
      if (!controller.signal.aborted) setAiFeedback(t("تعذر توليد اقتراح الآن، حاول مرة أخرى.", "Couldn't generate a suggestion right now, try again."));
    } finally {
      setIsAiSuggesting(false);
    }
  }

  const lastMessage = activeConversation.messages?.[activeConversation.messages.length - 1];
  const autoDraftKey = hasActiveConversation && lastMessage?.direction === "in" ? `${activeConversation.id}:${lastMessage.id}` : "";
  useEffect(() => {
    if (!autoDraft || !autoDraftKey || googleAiDisabled || aiOperation !== "reply" || isComposerDisabled || message.trim()) return;
    if (autoDraftTried.current.has(autoDraftKey)) return;
    autoDraftTried.current.add(autoDraftKey);
    void handleSuggestReply();
    if (!activeConversation.tags?.length) {
      const conversationId = activeConversation.id;
      fetch(`/api/conversations/${conversationId}/classify`, { method: "POST" }).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoDraft, autoDraftKey, googleAiDisabled]);

  async function handleTranscribeAudio(messageId: string) {
    if (!activeConversation.id || transcribingMessageId || googleAiDisabled) return;
    setTranscribingMessageId(messageId);
    setTranscribeErrors((current) => ({ ...current, [messageId]: "" }));
    try {
      const response = await fetch(`/api/conversations/${activeConversation.id}/messages/${messageId}/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language })
      });
      const result = await response.json().catch(() => null) as { ok?: boolean; data?: { transcript: string }; error?: string } | null;
      if (response.ok && result?.ok && result.data?.transcript) {
        setTranscripts((current) => ({ ...current, [messageId]: result.data!.transcript }));
      } else {
        setTranscribeErrors((current) => ({ ...current, [messageId]: result?.error || t("تعذر تفريغ الرسالة الصوتية", "Couldn't transcribe the voice message") }));
      }
    } catch {
      setTranscribeErrors((current) => ({ ...current, [messageId]: t("تعذر تفريغ الرسالة الصوتية، حاول مرة أخرى", "Couldn't transcribe the voice message, try again") }));
    } finally {
      setTranscribingMessageId("");
    }
  }

  async function handleAudioToggle() {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      notify(t("تسجيل الصوت غير مدعوم في هذا المتصفح.", "Audio recording is not supported in this browser."), "error");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // The permission prompt can outlast the inbox.
      if (!inboxOpen.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const mimeType = getSupportedAudioMimeType();
      if (!mimeType) {
        stream.getTracks().forEach((track) => track.stop());
        notify(t("المتصفح يسجل بصيغة غير مدعومة. جرّب تحديث المتصفح.", "Your browser recorded an unsupported format. Try updating your browser."), "error");
        return;
      }

      const recordingConversationId = activeConversation.id;
      const recordingCustomer = activeConversation.customer;
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };

      recorder.onstop = async () => {
        const audioBlob = new Blob(audioChunksRef.current, { type: recorder.mimeType || mimeType });
        stream.getTracks().forEach((track) => track.stop());
        setRecording(null);

        if (!audioBlob.size || recordingDiscarded.current) return;
        const dataUrl = await readFileAsDataUrl(audioBlob).catch(() => "");
        if (!dataUrl) {
          notify(t("تعذر تجهيز التسجيل الصوتي.", "Could not prepare the audio recording."), "error");
          return;
        }

        reviewAttachment(recordingConversationId, {
          type: "audio",
          url: dataUrl,
          name: getAudioFileName(audioBlob.type),
          mimeType: audioBlob.type
        });
      };

      recordingDiscarded.current = false;
      recorder.start();
      setPlusOpen(false);
      setRecording({ conversationId: recordingConversationId, customer: recordingCustomer, startedAt: Date.now() });
    } catch {
      setRecording(null);
      notify(t("تعذر تشغيل الميكروفون. تأكد من السماح للمتصفح باستخدام الميكروفون.", "Could not access the microphone. Make sure the browser has microphone permission."), "error");
    }
  }

  function handleEmojiSelect(emoji: string) {
    const input = messageInputRef.current;
    const start = input?.selectionStart ?? message.length;
    const end = input?.selectionEnd ?? message.length;
    const nextMessage = `${message.slice(0, start)}${emoji}${message.slice(end)}`;

    onChangeMessage(nextMessage);
    setRecentEmojis((current) => {
      const next = [emoji, ...current.filter((item) => item !== emoji)].slice(0, 24);
      try {
        window.localStorage.setItem(RECENT_EMOJIS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Keep the current session useful even if browser storage is unavailable.
      }
      return next;
    });
    window.requestAnimationFrame(() => {
      input?.focus();
      const cursor = start + emoji.length;
      input?.setSelectionRange(cursor, cursor);
    });
  }

  function handleQuickReplySelect(reply: QuickReply) {
    if (quickReplyMatch) {
      onChangeMessage(`${message.slice(0, quickReplyMatch.index)}${quickReplyMatch[0].startsWith(" ") ? " " : ""}${reply.text}`);
    } else {
      onChangeMessage(reply.text);
    }
    fetch(`/api/quick-replies/${reply.id}/use`, { method: "POST" }).catch(() => {});
  }

  async function handleAddTag(tagName: string) {
    if (!tagName || activeConversation.tags.includes(tagName)) return;
    await onChangeTags([...activeConversation.tags, tagName]);
  }

  async function handleRemoveTag(tagName: string) {
    await onChangeTags(activeConversation.tags.filter((tag) => tag !== tagName));
  }

  function startMessageReply(messageId: string) {
    setMessageMenu(null);
    onChangeReplyTarget(messageId);
    onChangeComposerMode("reply");
    window.setTimeout(() => messageInputRef.current?.focus(), 0);
  }

  async function copyMessageText(text: string) {
    setMessageMenu(null);
    try {
      await navigator.clipboard.writeText(text);
      notify(t("تم النسخ", "Copied"), "success");
    } catch {
      notify(t("تعذر النسخ، حدد النص وانسخه يدويًا", "Couldn't copy. Select the text and copy it manually."), "error");
    }
  }

  async function handleCommentReplySubmit(messageId: string) {
    const reply = commentReplyText.trim();
    if (!reply) return;

    await onSendCommentReply(messageId, reply);
    setCommentReplyTarget("");
    setCommentReplyText("");
  }


  const isLinkedinConversation = activeConversation.channel === "linkedin";
  const sideInner = hasActiveConversation ? (
    <div className="inbox-side">
        <div className="inbox-side-head"><span className="avatar">{activeConversation.initial}</span><b>{activeConversation.customer}</b><small className={`channel-pill ${activeConversation.channel || "whatsapp"}`}><i />{getChannelLabel(activeConversation, language)}</small></div>
        <dl className="side-rows">
          {/* A LinkedIn commenter has no phone (the field holds their LinkedIn id) and is never a lead (lib/linkedin-data.ts). */}
          {isLinkedinConversation ? null : <div><dt>{t("الجوال", "Phone")}</dt><dd dir="ltr">{activeConversation.phone}</dd></div>}
          <div><dt>{t("المسؤول", "Assigned to")}</dt><dd>{activeConversation.assignee}</dd></div>
          {isCarShowroom || isLinkedinConversation ? null : <div><dt>{t("الحالة", "Lead status")}</dt><dd><LeadStatusControl conversationId={activeConversation.id} /></dd></div>}
        </dl>
        {isCarShowroom ? <CustomerCarOrders conversationId={activeConversation.id} /> : null}
        {activeConversation.attrPageId ? <section className="side-source" aria-label={t("مصدر العميل", "Customer attribution")}>
          <h3 className="side-title">{t("مصدر العميل", "Customer attribution")}</h3>
          <dl className="side-rows">
            {[
              [t("الصفحة", "Page"), activeConversation.attrPageId],
              [t("الرابط", "Link"), activeConversation.attrLinkId],
              [t("الزر", "Button"), activeConversation.attrButtonId],
              [t("المصدر", "Source"), activeConversation.attrUtmSource],
              [t("الوسيط", "Medium"), activeConversation.attrUtmMedium],
              [t("الحملة", "Campaign"), activeConversation.attrUtmCampaign],
              [t("المحتوى", "Content"), activeConversation.attrUtmContent],
              [t("المُحيل", "Referrer"), activeConversation.attrReferrer]
            ].filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd dir="auto">{value}</dd></div>)}
          </dl>
        </section> : null}
        <h3 className="side-title">{t("الوسوم", "Tags")}</h3>
        <div className="side-tags">
          {activeConversation.tags.map((tagName) => <button key={tagName} type="button" className="side-tag" title={t("إزالة الوسم", "Remove tag")} onClick={() => void handleRemoveTag(tagName)}>{tagName}</button>)}
          {availableTags.length ? <CustomSelect placeholder={t("＋ وسم", "+ Tag")} value="" onChange={(value) => { void handleAddTag(value); }} options={availableTags.map((tag) => ({ value: tag.name, label: tag.name }))} /> : null}
        </div>
      </div>
  ) : null;

  return (
    <div className="inbox-page">
    <PageHero
      headingLevel="h2"
      eyebrow={t("المحادثات", "Conversations")}
      title={t("صندوق الوارد", "Inbox")}
      description={t("كل رسائل عملائك من كل القنوات في مكان واحد، مع إسناد وتصعيد ومتابعة.", "All customer messages from every channel in one place, with assignment, escalation and follow-up.")}
      chips={[t(`${counts.all} محادثة`, `${counts.all} conversations`), t(`${counts.escalated} تصعيد`, `${counts.escalated} escalated`), t(`${counts.unread} غير مقروءة`, `${counts.unread} unread`)]}
      action={<><button className="camp-hero-new" type="button" onClick={() => setNewChatOpen(true)}>{t("＋ محادثة جديدة", "+ New conversation")}</button><label className="camp-hero-search"><input value={search} onChange={(event) => onChangeSearch(event.target.value)} placeholder={t("ابحث بالاسم أو الجوال أو نص الرسالة...", "Search name, phone or message...")} aria-label={t("بحث في المحادثات", "Search conversations")} /></label></>}
    />
    {newChatOpen ? (
      <div className="inbox-newchat" role="dialog" aria-modal="true" aria-label={t("محادثة جديدة", "New conversation")} onClick={(event) => { if (event.target === event.currentTarget) setNewChatOpen(false); }}>
        <form onSubmit={(event) => { event.preventDefault(); void onOpenByPhone?.(newChatPhone.trim(), newChatName.trim() || undefined); setNewChatOpen(false); setNewChatPhone(""); setNewChatName(""); }}>
          <h2>{t("محادثة جديدة", "New conversation")}</h2>
          <label>{t("رقم الجوال", "Phone number")}<input dir="ltr" required inputMode="tel" value={newChatPhone} onChange={(event) => setNewChatPhone(event.target.value)} placeholder="966501112233" /></label>
          <label>{t("الاسم (اختياري)", "Name (optional)")}<input value={newChatName} onChange={(event) => setNewChatName(event.target.value)} /></label>
          <div><button className="btn primary" type="submit" disabled={!newChatPhone.trim()}>{t("فتح المحادثة", "Open conversation")}</button><button className="btn secondary" type="button" onClick={() => setNewChatOpen(false)}>{t("إلغاء", "Cancel")}</button></div>
        </form>
      </div>
    ) : null}
    <section className={`inbox-grid ${mobileChatOpen ? "chat-open" : ""} ${wide && hasActiveConversation ? "has-side" : ""}`}>
      <aside className="conversation-column">
        <div className="column-head">
          <div className="inbox-title">
            <span>{t("صندوق الوارد", "Inbox")}</span>
            <small>{t(`${displayedConversations.length} محادثة ضمن العرض الحالي`, `${displayedConversations.length} conversations in this view`)}</small>
          </div>
        </div>
        <div className="conversation-tabs" role="tablist" aria-label={t("حالات المحادثات", "Conversation states")}>
          {tabsMode !== "employee" ? (
            <FilterButton active={filter === "all"} count={counts.all} label={t("الكل", "All")} onClick={() => onChangeFilter("all")} />
          ) : null}
          <FilterButton
            active={filter === "mine"}
            count={counts.mine}
            label={t("محادثاتي", "Mine")}
            onClick={() => onChangeFilter("mine")}
          />
          {tabsMode !== "employee" ? (
            <FilterButton
              active={filter === "escalated"}
              count={counts.escalated}
              label={t("تصعيد", "Escalated")}
              onClick={() => onChangeFilter("escalated")}
              tone="danger"
            />
          ) : null}
          <FilterButton
            active={filter === "unread"}
            count={counts.unread}
            label={t("غير مقروء", "Unread")}
            onClick={() => onChangeFilter("unread")}
          />
          {tabsMode !== "owner" ? (
            <FilterButton
              active={filter === "closed"}
              count={counts.closed}
              label={t("مغلقة", "Closed")}
              onClick={() => onChangeFilter("closed")}
            />
          ) : null}
          {tabsMode === "owner" ? (
            <div className="conversation-more" ref={moreTabsRef}>
              <button
                type="button"
                className={`conversation-tabs-toggle ${moreTabsOpen ? "open" : ""}`}
                aria-expanded={moreTabsOpen}
                aria-haspopup="menu"
                aria-label={t("عرض بقية الحالات", "Show more states")}
                onClick={(event) => {
                  // The tabs row scrolls and clips what hangs below it, so the menu is placed on the page itself (fixed) under the arrow.
                  const rect = event.currentTarget.getBoundingClientRect();
                  const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
                  setMoreTabsPos({ position: "fixed", top: rect.bottom + 6, ...(rtl ? { right: Math.max(8, window.innerWidth - rect.right) } : { left: Math.max(8, rect.left) }) });
                  setMoreTabsOpen((current) => !current);
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
              </button>
              {moreTabsOpen ? (
                <div className="conversation-more-menu" role="menu" style={moreTabsPos}>
                  {([
                    ["unassigned", t("غير مسندة", "Unassigned"), counts.unassigned],
                    ["assigned", t("مسندة", "Assigned"), counts.assigned],
                    ["closed", t("مغلقة", "Closed"), counts.closed]
                  ] as const).map(([key, label, count]) => (
                    <button key={key} type="button" role="menuitemradio" aria-checked={filter === key} className={filter === key ? "active" : ""} onClick={() => { onChangeFilter(key); setMoreTabsOpen(false); }}>
                      <span>{label}</span>
                      {count ? <b>{count}</b> : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {tabsMode === "owner" && filter === "unassigned" ? (
            <FilterButton active count={counts.unassigned} label={t("غير مسندة", "Unassigned")} onClick={() => onChangeFilter("unassigned")} />
          ) : null}
          {tabsMode === "owner" && filter === "assigned" ? (
            <FilterButton active count={counts.assigned} label={t("مسندة", "Assigned")} onClick={() => onChangeFilter("assigned")} />
          ) : null}
          {tabsMode === "owner" && filter === "closed" ? (
            <FilterButton active count={counts.closed} label={t("مغلقة", "Closed")} onClick={() => onChangeFilter("closed")} />
          ) : null}
        </div>
        <div className="inbox-search-tools">
          <label className="search-box">
            <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m16.5 16.5 4 4" /></svg>
            <input
              ref={searchInputRef}
              value={search}
              onChange={(event) => onChangeSearch(event.target.value)}
              placeholder={t("ابحث بالاسم، الجوال، البريد أو نص الرسالة", "Search name, phone, email, or message")}
              aria-label={t("البحث في المحادثات", "Search conversations")}
            />
            {search ? <button type="button" aria-label={t("مسح البحث", "Clear search")} onClick={() => onChangeSearch("")}>×</button> : null}
          </label>
          <div className="inbox-tool-row">
            <button className={`inbox-filter-toggle ${filtersOpen ? "active" : ""}`} type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((current) => !current)}>
              <span aria-hidden="true">☷</span>{t("الفلاتر", "Filters")}{activeAdvancedFilterCount ? <b>{activeAdvancedFilterCount}</b> : null}
            </button>
            <button className="inbox-filter-toggle inbox-export-toggle" type="button" title={t("تصدير المحادثات", "Export conversations")} aria-label={t("تصدير المحادثات", "Export conversations")} onClick={() => setExportOpen(true)}>
              <span aria-hidden="true">⤓</span>
            </button>
            {exportOpen ? <ConversationExportDialog canSeeNotes={tabsMode !== "employee"} onClose={() => setExportOpen(false)} /> : null}
            <label className="inbox-sort">
              <span className="sr-only">{t("ترتيب المحادثات", "Sort conversations")}</span>
              <select value={sortMode} onChange={(event) => setSortMode(event.target.value as typeof sortMode)}>
                <option value="newest">{t("الأحدث أولًا", "Newest first")}</option>
                <option value="waiting">{t("الأطول انتظارًا", "Longest waiting")}</option>
                <option value="oldest">{t("الأقدم أولًا", "Oldest first")}</option>
                <option value="priority">{t("حسب الأولوية", "By priority")}</option>
              </select>
            </label>
            {(activeAdvancedFilterCount || sortMode !== "newest") ? <button className="inbox-reset" type="button" onClick={resetAdvancedFilters}>{t("إعادة تعيين", "Reset")}</button> : null}
          </div>
          {filtersOpen ? (
            <div className="inbox-advanced-filters">
              <label><span>{t("القناة", "Channel")}</span><select value={selectedChannel} onChange={(event) => onChangeChannel(event.target.value as ConversationChannelFilter)}><option value="all">{t("كل القنوات", "All channels")}</option>{conversationChannels.map((channel) => <option key={channel} value={channel}>{getChannelName(channel, language)}</option>)}</select></label>
              <label><span>{t("الموظف", "Assignee")}</span><select value={assigneeFilter} onChange={(event) => setAssigneeFilter(event.target.value)}><option value="all">{t("كل الموظفين", "All assignees")}</option>{assigneeOptions.map((assignee) => <option key={assignee} value={assignee}>{assignee}</option>)}</select></label>
              <label><span>{t("الوسم", "Tag")}</span><select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}><option value="all">{t("كل الوسوم", "All tags")}</option>{tags.map((tag) => <option key={tag.id} value={tag.name}>{tag.name}</option>)}</select></label>
              <label><span>{t("الأولوية", "Priority")}</span><select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value as typeof priorityFilter)}><option value="all">{t("كل الأولويات", "All priorities")}</option><option value="urgent">{t("عاجلة", "Urgent")}</option><option value="high">{t("مرتفعة", "High")}</option><option value="normal">{t("عادية", "Normal")}</option></select></label>
              <label><span>{t("آخر نشاط", "Last activity")}</span><select value={dateFilter} onChange={(event) => setDateFilter(event.target.value as typeof dateFilter)}><option value="all">{t("كل التواريخ", "Any time")}</option><option value="today">{t("آخر 24 ساعة", "Last 24 hours")}</option><option value="week">{t("آخر 7 أيام", "Last 7 days")}</option><option value="month">{t("آخر 30 يومًا", "Last 30 days")}</option></select></label>
              <div className="inbox-saved-view-actions">
                <button type="button" onClick={saveCurrentView}>{t("☆ حفظ الفلاتر كعرض", "☆ Save filters as view")}</button>
                {savedView ? <button className="saved" type="button" onClick={applySavedView}>{t("تطبيق العرض المحفوظ", "Apply saved view")}</button> : null}
              </div>
            </div>
          ) : null}
          <small className="inbox-count-note">{t("العدادات لحظية وتتأثر بالقناة المختارة، بينما القائمة تتأثر بجميع الفلاتر.", "Counts are live and channel-aware; the list reflects all filters.")}</small>
          <small className="inbox-shortcuts" aria-label={t("اختصارات لوحة المفاتيح", "Keyboard shortcuts")}>{t("/ بحث · J/K تنقّل · U غير مقروء · E إغلاق أو فتح", "/ search · J/K navigate · U unread · E close or reopen")}</small>
        </div>
        {selecting && onBulkAction ? (
          <div className="bulk-bar" role="group" aria-label={t("إسناد المحادثات المحددة", "Assign the selected conversations")}>
            <button
              className={`bulk-all ${selectedIds.length && selectedIds.length === displayedConversations.length ? "on" : ""}`}
              type="button"
              role="checkbox"
              aria-checked={selectedIds.length === displayedConversations.length && displayedConversations.length > 0}
              aria-label={t(`تحديد الكل (${displayedConversations.length})`, `Select all (${displayedConversations.length})`)}
              title={t(`تحديد الكل (${displayedConversations.length})`, `Select all (${displayedConversations.length})`)}
              onClick={() => setSelectedIds(selectedIds.length === displayedConversations.length ? [] : displayedConversations.map((conversation) => conversation.id))}
            >
              {selectedIds.length && selectedIds.length === displayedConversations.length ? "✓" : ""}
            </button>
            <span className="bulk-count" aria-label={t(`${selectedIds.length} محددة`, `${selectedIds.length} selected`)}>{selectedIds.length}</span>
            <select value={bulkAction} onChange={(event) => setBulkAction(event.target.value as typeof bulkAction)} aria-label={t("الإجراء", "Action")}>
              <option value="assign">{t("إسناد لموظف", "Assign to an employee")}</option>
              <option value="close">{t("إغلاق", "Close")}</option>
              {canReopenConversation ? <option value="reopen">{t("إعادة فتح", "Reopen")}</option> : null}
              {canDeleteConversation ? <option value="delete">{t("حذف", "Delete")}</option> : null}
            </select>
            {bulkAction === "assign" ? (
              <select value={bulkAssignee} onChange={(event) => setBulkAssignee(event.target.value)} aria-label={t("الموظف", "Employee")}>
                <option value="">{t("اختر الموظف", "Choose an employee")}</option>
                {assigneeOptions.map((name) => <option key={name} value={name}>{name === "بدون موظف" ? t("بدون موظف", "No one") : name}</option>)}
              </select>
            ) : null}
            <button
              className={`bulk-assign${bulkAction === "delete" ? " danger" : ""}`}
              type="button"
              disabled={bulkBusy || !selectedIds.length || (bulkAction === "assign" && !bulkAssignee)}
              onClick={async () => {
                setBulkBusy(true);
                try {
                  await onBulkAction(selectedIds, bulkAction === "assign" ? { type: "assign", assignee: bulkAssignee } : { type: bulkAction });
                  setSelectedIds([]);
                  setBulkAssignee("");
                } finally { setBulkBusy(false); }
              }}
            >
              {bulkBusy ? t("جارٍ التنفيذ…", "Working…") : bulkAction === "delete" ? t("حذف المحدد", "Delete selected") : t("تنفيذ", "Apply")}
            </button>
            <button className="bulk-cancel" type="button" aria-label={t("إلغاء التحديد", "Clear selection")} title={t("إلغاء التحديد", "Clear selection")} onClick={() => { setSelectedIds([]); setBulkAssignee(""); }}>×</button>
          </div>
        ) : null}
        {filter === "escalated" && onDismissEscalation && displayedConversations.length > 1 ? (
          <div className="escalation-bar">
            <span>{t("لا تحتاج رداً؟", "No reply needed?")}</span>
            <button type="button" onClick={() => void onDismissEscalation((selecting ? displayedConversations.filter((conversation) => selectedIds.includes(conversation.id)) : displayedConversations).map((conversation) => conversation.id)).then(() => setSelectedIds([]))}>
              {selecting ? t("إزالة المحدد من التصعيد", "Remove selected") : t(`إزالة الكل من التصعيد (${displayedConversations.length})`, `Remove all (${displayedConversations.length})`)}
            </button>
          </div>
        ) : null}
        <div className={`conversation-list ${onBulkAction && canChangeAssignee ? "has-pick" : ""}`} aria-live="polite">
          {pagedConversations.map((conversation) => {
            const active = conversation.id === activeConversation.id;
            return (
              <ConversationCard
                key={conversation.id}
                conversation={conversation}
                active={active}
                picked={selectedIds.includes(conversation.id)}
                selecting={selecting}
                canPick={Boolean(onBulkAction) && canChangeAssignee}
                canDismiss={filter === "escalated" && Boolean(onDismissEscalation)}
                held={active ? undefined : heldAttachments[conversation.id]}
                draft={active ? "" : drafts?.[conversation.id]?.text ?? ""}
                tabsMode={tabsMode}
                currentUserName={currentUserName}
                workspace={workspaces.state}
                minute={filterReferenceTime}
                handlers={cardHandlers}
                onOpenMenu={setConversationMenu}
                onSelect={setSelectedIds}
              />
            );
          })}
          {!displayedConversations.length && dataLoading ? <SkeletonLines count={7} label={t("جارٍ تحميل المحادثات", "Loading conversations")} /> : null}
          {!displayedConversations.length && !dataLoading && !visibleConversations.length && selectedChannel === "all" ? (
            <EmptyState
              title={t("لا توجد محادثات بعد", "No conversations yet")}
              description={t("تصل هنا رسائل عملائك من واتساب وبقية القنوات. اربط قناة أو شارك رابط واتساب الخاص بك لتبدأ.", "Your customers' messages from WhatsApp and the other channels arrive here. Connect a channel or share your WhatsApp link to begin.")}
              action={<a className="btn primary" href="/dashboard?view=settings">{t("ربط قناة", "Connect a channel")}</a>}
            />
          ) : null}
          {!displayedConversations.length && !dataLoading && !(selectedChannel === "all" && !visibleConversations.length) ? (
            <div className="conversation-list-empty"><span aria-hidden="true">⌕</span><b>{t("لا توجد نتائج مطابقة", "No matching conversations")}</b><small>{t("غيّر كلمات البحث أو أعد تعيين الفلاتر.", "Change the search or reset filters.")}</small><button type="button" onClick={resetAdvancedFilters}>{t("إعادة تعيين الفلاتر", "Reset filters")}</button></div>
          ) : null}
          {displayedConversations.length > listLimit ? <button className="conversation-load-more" type="button" onClick={() => setListLimit((current) => current + 60)}>{t(`عرض 60 محادثة إضافية (${displayedConversations.length - listLimit} متبقية)`, `Load 60 more (${displayedConversations.length - listLimit} remaining)`)}</button> : null}
          {contextConversation ? (
            <div
              ref={conversationMenuRef}
              className="conversation-context-menu"
              style={{ left: conversationMenu?.x, top: conversationMenu?.y, "--menu-top": `${conversationMenu?.y ?? 0}px` } as CSSProperties}
              role="menu"
              aria-label={t("خيارات المحادثة", "Conversation options")}
              onClick={(event) => event.stopPropagation()}
            >
              <b>{contextConversation.customer}</b>
              <button
                type="button"
                onClick={() => {
                  setConversationMenu(null);
                  void onMarkConversationUnread(contextConversation.id);
                }}
              >
                {t("تعيين كغير مقروء", "Mark as unread")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConversationMenu(null);
                  void onToggleConversationStatus(contextConversation.id);
                }}
              >
                {contextConversation.status === "closed" ? t("إعادة فتح المحادثة", "Reopen conversation") : t("إغلاق المحادثة", "Close conversation")}
              </button>
              {contextConversation.isEscalated && onDismissEscalation ? (
                <button
                  type="button"
                  onClick={() => {
                    setConversationMenu(null);
                    void onDismissEscalation([contextConversation.id]);
                  }}
                >
                  {t("إزالة من التصعيد", "Remove from escalated")}
                </button>
              ) : null}
              {canChangeAssignee ? (
                <div className="context-menu-section">
                  <span>{t("إسناد إلى", "Assign to")}</span>
                  {assigneeOptions.map((assignee) => (
                    <button
                      key={assignee}
                      type="button"
                      onClick={() => {
                        setConversationMenu(null);
                        void onAssignConversation(contextConversation.id, assignee);
                      }}
                    >
                      {assignee}
                    </button>
                  ))}
                </div>
              ) : null}
              {canDeleteConversation ? (
                <button
                  className="danger"
                  type="button"
                  onClick={() => {
                    setConversationMenu(null);
                    void onDeleteConversationById(contextConversation.id);
                  }}
                >
                  {t("حذف المحادثة", "Delete conversation")}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </aside>

      <section className="chat-column">
        {!hasActiveConversation ? (
          <div className="conversation-empty-state">
            <h2>{longestWaiting ? t(`محادثات تنتظر الرد: ${waitingConversations.length}`, `Waiting for a reply: ${waitingConversations.length}`) : t("لا أحد ينتظر الرد", "No one is waiting for a reply")}</h2>
            <p>{longestWaiting
              ? t(`أطولها انتظارًا ${longestWaiting.customer}، منذ ${getWaitBadge(longestWaiting, language)?.label}.`, `${longestWaiting.customer} has waited longest: ${getWaitBadge(longestWaiting, language)?.label}.`)
              : t("اختر محادثة من القائمة لعرض الرسائل وبيانات العميل وإجراءات الإسناد.", "Select a conversation to view messages, customer details, and assignment actions.")}</p>
            <div className="conversation-empty-actions">
              {longestWaiting ? <button className="reply-oldest" type="button" onClick={() => { onChangeSelectedConversation(longestWaiting.id); onChangeChatPanel("chat"); onSetMobileChatOpen(true); }}>{t("رد على الأقدم", "Reply to the longest waiting")}</button> : null}
              <button type="button" onClick={() => searchInputRef.current?.focus()}>{t("البحث عن عميل", "Find a customer")}</button>
              {tabsMode === "owner" ? <button type="button" onClick={() => onChangeFilter("unassigned")}>{t("عرض غير المسندة", "View unassigned")}</button> : null}
              <button type="button" onClick={() => onChangeFilter("unread")}>{t("عرض غير المقروءة", "View unread")}</button>
            </div>
          </div>
        ) : (
          <>
        <div className="chat-head">
          <button className="mobile-back" type="button" onClick={() => onSetMobileChatOpen(false)}>
            {t("رجوع", "Back")}
          </button>
          <span className="avatar-wrap"><span className="avatar">{activeConversation.initial}</span><em className={`channel-dot ${activeConversation.channel || "whatsapp"}`}><ChannelDotIcon id={activeConversation.channel || "whatsapp"} /></em></span>
           <button className="chat-customer" type="button" onClick={() => onChangeChatPanel("profile")}>
            <small className={`channel-badge ${activeConversation.channel || "whatsapp"}`}>
              <ChannelIcon id={activeConversation.channel || "whatsapp"} />
              {getChannelLabel(activeConversation, language)}
            </small>
             <b>{activeConversation.customer}</b>
             {activeConversation.handle ? <small className="chat-customer-handle" dir="ltr">{activeConversation.handle}</small> : null}
             <span className={`chat-status-label ${activeConversation.status}`}>{statusLabel(activeConversation.status, language)}</span>
           </button>
          <div className="chat-head-actions">
            <label className="assign-field">
              {t("مسند إلى", "Assigned to")}
              {canChangeAssignee ? (
                <CustomSelect
                  value={activeConversation.assignee}
                  onChange={(value) => {
                    // "ws:<employee id>": an employee of another project of the same account.
                    if (value.startsWith("ws:")) void workspaces.assignAcross(activeConversation.id, value.slice(3)).then((error) => { if (error) notify(error, "error"); });
                    else onChangeAssignee(value);
                  }}
                  options={[
                    ...assigneeOptions.map((member) => ({ value: member, label: member })),
                    ...otherProjectStaff.map((row) => ({ value: `ws:${row.employeeId}`, label: `${row.name} — ${row.projectName}` }))
                  ]}
                />
              ) : (
                <span className="readonly-assignee">{activeConversation.assignee}</span>
              )}
            </label>
            <button
              className="chat-close-btn btn soft"
              disabled={!canToggleConversation}
              title={!canToggleConversation ? t("فتح المحادثة متاح للمالك أو المشرف فقط", "Only the owner or a supervisor can reopen a conversation") : undefined}
              type="button"
              onClick={onCloseConversation}
            >
              {isClosed ? (canReopenConversation ? t("فتح المحادثة", "Reopen conversation") : t("مغلقة", "Closed")) : (
                <>
                  {/* Says what closes: a bare "close" next to the back arrow read as "leave this screen". */}
                  <span className="chat-close-full">{t("إغلاق المحادثة", "Close conversation")}</span>
                  <span className="chat-close-short">{t("إنهاء", "End")}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {!wide ? <div className="chat-tabs">
          <button className={chatPanel === "chat" ? "active" : ""} type="button" onClick={() => onChangeChatPanel("chat")}>
            {t("المحادثة", "Conversation")}
          </button>
          <button className={chatPanel === "profile" ? "active" : ""} type="button" onClick={() => onChangeChatPanel("profile")}>
            {t("ملف العميل", "Customer profile")}
          </button>
        </div> : null}

        {chatPanel === "chat" || wide ? (
          <div className="chat-panel">
            <AdSourceBanner conversationId={activeConversation.id} />
            {activeConversation.isEscalated && onNudgeAssignee ? (
              <EscalationNudge
                key={`nudge:${activeConversation.id}`}
                assignee={activeConversation.assignee}
                currentUserName={currentUserName}
                onNudge={() => onNudgeAssignee(activeConversation.id)}
                onDismiss={onDismissEscalation ? () => onDismissEscalation([activeConversation.id]) : undefined}
              />
            ) : null}
            <div className="messages" ref={messagesContainerRef} onScroll={chatScroll.onScroll} onLoadCapture={chatScroll.followLatest}>
              {viewerIndex !== null && viewerItems.length ? <MediaViewer items={viewerItems} startIndex={viewerIndex} language={language === "en" ? "en" : "ar"} onClose={() => setViewerIndex(null)} /> : null}
              {activeConversation.messages.map((item, index, all) => (
                <Fragment key={item.id}>
                {(() => {
                  // A small date chip above the first message of each day.
                  const when = item.createdAt ? new Date(item.createdAt) : null;
                  if (!when || Number.isNaN(when.getTime())) return null;
                  const before = index > 0 && all[index - 1].createdAt ? new Date(all[index - 1].createdAt as string) : null;
                  if (before && !Number.isNaN(before.getTime()) && riyadhDayKey(before) === riyadhDayKey(when)) return null;
                  return <div className="message-day-chip"><span>{messageDayLabel(when, language === "en" ? "en" : "ar")}</span></div>;
                })()}
                {item.source?.type === "system_assignment" || item.source?.type === "system_escalation" || item.source?.type === "system_escalation_dismissed" || item.source?.type === "system_nudge" ? (
                  <div className={`message-system-line${item.source.type === "system_nudge" ? " nudge" : ""}`} key={item.id}>
                    <span>{item.text}</span>
                  </div>
                ) : (
                <div
                  className={`message-bubble ${item.direction} channel-${activeConversation.channel || "whatsapp"}${isGroupedMessage(all[index - 1], item) ? " grouped" : ""}`}
                  tabIndex={-1}
                  key={item.id}
                  onContextMenu={(event) => {
                    if (isDeletedMessageText(item.text)) return;
                    event.preventDefault();
                    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a.message-link")?.href : undefined;
                    setMessageMenu({
                      messageId: item.id,
                      x: Math.max(12, Math.min(event.clientX, window.innerWidth - 230)),
                      y: Math.max(12, Math.min(event.clientY, window.innerHeight - 160)),
                      link
                    });
                  }}
                >
                  <div className="message-heading">
                  {item.direction !== "note" ? (
                    <span
                      className={`message-channel-mark ${activeConversation.channel || "whatsapp"}`}
                      aria-label={`${getChannelLabel(activeConversation, language)} — ${item.direction === "in" ? activeConversation.customer : item.author || currentUserName}`}
                    >
                      <ChannelIcon id={activeConversation.channel || "whatsapp"} />
                      <span>{item.direction === "in" ? activeConversation.customer : item.author || currentUserName}</span>
                    </span>
                  ) : null}
                  <div className="message-actions">
                  {!isDeletedMessageText(item.text) ? (
                    <button
                      className="message-reply-action"
                      type="button"
                      aria-label={t("رد على الرسالة", "Reply to message")}
                      title={t("رد على الرسالة", "Reply to message")}
                      onClick={() => startMessageReply(item.id)}
                    >
                      ↩
                    </button>
                  ) : null}
                  {!isDeletedMessageText(item.text) && item.text.trim() ? (
                    <button className="message-copy-action" type="button" aria-label={t("نسخ الرسالة", "Copy message")} title={t("نسخ الرسالة", "Copy message")} onClick={() => void copyMessageText(item.text)}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V4H4v12h4" /></svg>
                    </button>
                  ) : null}
                  {item.direction === "out" &&
                  !isDeletedMessageText(item.text) &&
                  (canDeleteAnyMessage || item.author === currentUserName) ? (
                    <button className="message-delete" type="button" aria-label={t("حذف الرسالة", "Delete message")} title={t("حذف الرسالة", "Delete message")} onClick={() => onDeleteMessage(item.id)} />
                  ) : null}
                  </div>
                  </div>
                  {item.direction === "note" ? <b>{t("ملاحظة خاصة، ", "Private note, ")}{item.author || currentUserName}</b> : null}
                  {item.replyTo ? (
                    <span className="message-reply-preview">
                      <b>{t("رد على ", "Reply to ")}{item.replyTo.author || t("رسالة مرتبطة", "linked message")}</b>
                      <span>{getMessagePreview(localizeCommentText(activeConversation.channel, item.replyTo.text || "", language), t)}</span>
                    </span>
                  ) : null}
                  {item.attachment && !isDeletedMessageText(item.text) ? (
                    item.attachment.type === "image" || item.attachment.type === "sticker" ? (
                      <>
                        {/* Provider and user attachments can be data/blob URLs, which next/image does not support. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <button type="button" className="message-attachment-open" onClick={() => openViewer(item.id)} aria-label={t(`عرض الصورة: ${item.attachment.name}`, `View image: ${item.attachment.name}`)}>
                          <img
                            className={item.attachment.type === "sticker" ? "message-attachment-sticker" : "message-attachment-image"}
                            src={item.attachment.url}
                            alt={item.attachment.name}
                          />
                        </button>
                      </>
                    ) : item.attachment.type === "video" ? (
                      <>
                        <video className="message-attachment-video" controls playsInline preload="metadata" aria-label={item.attachment.name}>
                          <source src={item.attachment.url} type={item.attachment.mimeType || "video/mp4"} />
                          <track kind="captions" />
                        </video>
                        <a className="message-attachment-link" href={item.attachment.url} download={item.attachment.name}>
                          {t("فتح الفيديو", "Open video")}
                        </a>
                      </>
                    ) : item.attachment.type === "document" ? (
                      <a className="message-attachment-document" href={item.attachment.url} download={item.attachment.name} onClick={(event) => { event.preventDefault(); openViewer(item.id); }}>
                        <span aria-hidden="true">📄</span>
                        <b>{item.attachment.name}</b>
                        <small>{t("فتح المستند", "Open document")}</small>
                      </a>
                    ) : (
                      <>
                        <audio className="message-attachment-audio" controls>
                          <source src={item.attachment.url} type={item.attachment.mimeType || "audio/ogg"} />
                          <track kind="captions" />
                        </audio>
                        <a className="message-attachment-link" href={item.attachment.url} download={item.attachment.name}>
                          {t("فتح الصوت", "Open audio")}
                        </a>
                        {!googleAiDisabled && (item.transcript || transcripts[item.id]) ? (
                          <p className="message-attachment-transcript">{item.transcript || transcripts[item.id]}</p>
                        ) : !googleAiDisabled ? (
                          <button
                            type="button"
                            className="message-attachment-transcribe-btn"
                            disabled={transcribingMessageId === item.id}
                            onClick={() => handleTranscribeAudio(item.id)}
                          >
                            {transcribingMessageId === item.id ? t("جاري تفريغ الصوت...", "Transcribing...") : t("تفريغ الصوت إلى نص", "Transcribe to text")}
                          </button>
                        ) : null}
                        {transcribeErrors[item.id] ? <small className="message-attachment-transcribe-error">{transcribeErrors[item.id]}</small> : null}
                      </>
                    )
                  ) : null}
                  {item.attachment?.type === "audio" && !isDeletedMessageText(item.text) ? (
                    <span>{`${item.text}: ${item.attachment.name}`}</span>
                  ) : item.attachment && (item.text === "صورة" || item.text === "فيديو وارد" || item.text === "ملصق وارد" || item.text === "مستند" || item.text === item.attachment.name) ? null : (
                    <span>{isDeletedMessageText(item.text) ? t("تم حذف هذه الرسالة", "This message was deleted") : <LinkifiedText text={formatEmailContent(localizeCommentText(activeConversation.channel, item.text, language))} />}</span>
                  )}
                  {item.source && activeConversation.channel !== "email" && item.source.type !== "x_dm" ? (
                    item.source.type === "lead_form" ? (
                      item.source.label || item.source.id ? (
                        <span className="message-source-card">
                          <b>{item.source.label || t("نموذج إعلان", "Ad form")}</b>
                          {item.source.id ? <small>{t("معرّف النموذج", "Form ID")}: <bdi dir="ltr">{item.source.id}</bdi></small> : null}
                        </span>
                      ) : null
                    ) : item.source.url ? (
                      <a className="message-source-card" href={item.source.url} target="_blank" rel="noreferrer">
                        <b>{item.source.label || t("البوست المرتبط بالتعليق", "Post linked to the comment")}</b>
                        <small>{t("فتح البوست", "Open post")}</small>
                      </a>
                    ) : (
                      <span className="message-source-card">
                        <b>{item.source.label || t("البوست المرتبط بالتعليق", "Post linked to the comment")}</b>
                        {item.source.id ? <small>{item.source.id}</small> : null}
                      </span>
                    )
                  ) : null}
                  {isInstagramCommentMessage(activeConversation.channel, item.text, item.direction) ? (
                    commentReplyTarget === item.id ? (
                      <div className="comment-reply-box">
                        <textarea
                          autoFocus
                          placeholder={t("اكتب ردك على التعليق", "Write your reply to the comment")}
                          value={commentReplyText}
                          onChange={(event) => setCommentReplyText(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || enterAddsNewLine()) return;
                            event.preventDefault();
                            void handleCommentReplySubmit(item.id);
                          }}
                        />
                        <div>
                          <button type="button" onClick={() => void handleCommentReplySubmit(item.id)}>
                            {t("إرسال الرد", "Send reply")}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCommentReplyTarget("");
                              setCommentReplyText("");
                            }}
                          >
                            {t("إلغاء", "Cancel")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        className="comment-reply-trigger"
                        type="button"
                        onClick={() => {
                          setCommentReplyTarget(item.id);
                          setCommentReplyText("");
                        }}
                      >
                        {t("رد على التعليق", "Reply to comment")}
                      </button>
                    )
                  ) : null}
                  <small className="message-meta">
                    {item.time}
                    {item.direction === "out" && (activeConversation.channel || "whatsapp") === "whatsapp" ? <MessageTicks status={item.deliveryStatus} t={t} /> : null}
                  </small>
                  {item.direction === "out" && activeConversation.channel === "whatsapp" && item.deliveryStatus === "failed" ? (
                    <small className="message-delivery-status failed" title={item.deliveryError || undefined}>
                      {(() => {
                        const plain = item.deliveryError ? accountFailureText(item.deliveryError) : null;
                        return plain ? t(`✗ فشل التسليم: ${plain[0]}`, `✗ Delivery failed: ${plain[1]}`) : t(`✗ فشل التسليم${item.deliveryError ? `: ${item.deliveryError}` : ""}`, `✗ Delivery failed${item.deliveryError ? `: ${item.deliveryError}` : ""}`);
                      })()}
                    </small>
                  ) : null}
                  {item.direction === "out" && item.deliveryStatus === "failed" && item.author !== "نظام" && !item.attachment && item.text.trim() && !isClosed && !activeConversation.windowExpired ? (
                    <button
                      type="button"
                      className="message-retry"
                      onClick={() => putBackFailedMessage(item.text)}
                    >
                      {t("إعادة كتابتها في خانة الرد", "Put it back in the reply box")}
                    </button>
                  ) : null}
                </div>
                )}
                </Fragment>
              ))}
            </div>
            <JumpToLatest away={chatScroll.away} unseen={chatScroll.unseen} onJump={chatScroll.jumpToLatest} t={t} />
            <RecordingBar recording={recording} onStop={() => stopRecording(false)} onCancel={() => stopRecording(true)} t={t} />
            {heldHere ? (
              <PendingAttachmentBar
                key={`attachment:${activeConversation.id}`}
                attachment={heldHere.attachment}
                customer={activeConversation.customer}
                busy={heldHere.sending}
                uploaded={heldHere.uploaded}
                blockedReason={isClosed ? t("المحادثة مغلقة. أعد فتحها للإرسال أو ألغِ المرفق.", "This conversation is closed. Reopen it to send, or cancel the attachment.") : activeConversation.windowExpired ? t("انتهت نافذة الرد (24 ساعة). لا يمكن إرسال المرفق الآن.", "The 24-hour reply window has ended. This attachment can't be sent now.") : undefined}
                focusRequest={attachmentFocusRequest}
                onSend={() => void sendPendingAttachment()}
                onCancel={() => cancelPendingAttachment(heldHere.attachment)}
                t={t}
              />
            ) : null}
            {contextMessage && typeof document !== "undefined" ? createPortal(
              <div
                className="message-context-menu"
                style={{ left: messageMenu?.x, top: messageMenu?.y }}
                role="menu"
                aria-label={t("خيارات الرسالة", "Message options")}
                onClick={(event) => event.stopPropagation()}
              >
                <button role="menuitem" type="button" onClick={() => startMessageReply(contextMessage.id)}>
                  {t("رد على الرسالة", "Reply to message")}
                </button>
                {contextMessage.text.trim() ? <button role="menuitem" type="button" onClick={() => void copyMessageText(contextMessage.text)}>{t("نسخ الرسالة", "Copy message")}</button> : null}
                {messageMenu?.link ? <button role="menuitem" type="button" onClick={() => void copyMessageText(messageMenu.link!)}>{t("نسخ الرابط", "Copy link")}</button> : null}
              </div>
            , document.body) : null}
            {instagramWindow !== "standard" && composerMode === "reply" && hasActiveConversation && !isClosed ? (
              <p className={`ig-window-note${instagramWindow === "ended" ? " ended" : ""}`} role="status">
                {instagramWindow === "human_agent"
                  ? t("مرّ أكثر من 24 ساعة: يُرسل ردك بصفتك موظف دعم (Human Agent)، وهذا متاح خلال 7 أيام من آخر رسالة للعميل.", "More than 24 hours have passed: your reply is sent as a human agent. This is available for 7 days after the customer's last message.")
                  : t("مرّت أكثر من 7 أيام على آخر رسالة من العميل، ولن يقبل انستقرام الرد حتى يراسلك من جديد.", "More than 7 days have passed since the customer's last message. Instagram won't accept a reply until they message you again.")}
              </p>
            ) : null}
            {hasActiveConversation && activeConversation.channel === "linkedin" ? (
              <p className="ig-window-note" role="status">{t("تُحذف تعليقات لينكد إن من لنكلي بعد 48 ساعة من كتابتها حسب شروط لينكد إن، وتبقى ردود فريقك.", "LinkedIn comments are deleted from Linkly 48 hours after they were written, as LinkedIn requires. Your team's replies stay.")}</p>
            ) : null}
            {hasActiveConversation && !googleAiDisabled ? <ConversationSummaryCard key={`summary:${activeConversation.id}`} conversationId={activeConversation.id} lastMessageId={activeConversation.messages[activeConversation.messages.length - 1]?.id || ""} /> : null}
            {templatePanelOpen && composerMode !== "note" ? (
              <TemplatePickerDialog
                templates={reopenTemplates}
                selected={selectedTemplate}
                failed={latestFailedMessage?.source?.type === "whatsapp_template" ? { template: latestFailedMessage.source.label || "", error: latestFailedMessage.deliveryError || t("رفضت القناة الرسالة", "The channel rejected it") } : null}
                openerPending={openerPending}
                windowExpired={Boolean(activeConversation.windowExpired)}
                quickReplies={activeConversation.windowExpired ? quickReplies.slice(0, 6).map((reply) => ({ reply, template: templateForQuickReply(reply) })) : []}
                labelOf={reopenTemplateLabel}
                onSelect={onChangeSelectedTemplate}
                onSend={onSendTemplate}
                onClose={() => setTemplatePanelOpen(false)}
              />
            ) : null}
            {activeConversation.windowExpired && composerMode !== "note" ? (
              <div className="window-notice wn">
                <div className="wn-head">
                  <b><span aria-hidden="true">⏱</span> {t("انتهت نافذة الرد (24 ساعة)", "Reply window ended (24 hours)")}</b>
                  {replyWindowAgeHours !== null ? <em className="wn-age">{t(`مرّت ${replyWindowAgeHours} ساعة`, `${replyWindowAgeHours} h ago`)}</em> : null}
                </div>
                {latestFailedMessage ? <p className="form-error" role="alert">{t(`تعذر تسليم آخر رسالة: ${latestFailedMessage.deliveryError || "رفضت القناة الرسالة"}.`, `The last message wasn't delivered: ${latestFailedMessage.deliveryError || "the channel rejected it"}.`)}</p> : null}
                <div className="wn-actions">
                  <button className="btn primary" type="button" onClick={() => setTemplatePanelOpen(true)}>{t("إرسال قالب", "Send a template")}</button>
                  <button type="button" className="btn soft window-notice-note-switch" onClick={() => onChangeComposerMode("note")}>{t("ملاحظة خاصة", "Private note")}</button>
                </div>
              </div>
            ) : (
              <>
                <div className="composer-modes">
                  <button className={composerMode === "reply" ? "active" : ""} type="button" onClick={() => onChangeComposerMode("reply")}>
                    {t("إضافة رد", "Add reply")}
                  </button>
                  <button
                    className={composerMode === "note" ? "active note" : "note"}
                    type="button"
                    onClick={() => onChangeComposerMode("note")}
                  >
                    {t("كتابة ملاحظة خاصة", "Write a private note")}
                  </button>
                </div>
                {replyTarget ? (
                  <div className="composer-reply-preview">
                    <div>
                      <b>{t("رد على ", "Reply to ")}{replyTarget.direction === "out" ? replyTarget.author || t("أنت", "You") : activeConversation.customer}</b>
                      <span>{getMessagePreview(localizeCommentText(activeConversation.channel, replyTarget.text, language), t)}</span>
                    </div>
                    <button type="button" aria-label={t("إلغاء الرد", "Cancel reply")} title={t("إلغاء الرد", "Cancel reply")} onClick={() => onChangeReplyTarget("")}>
                      ×
                    </button>
                  </div>
                ) : null}
                <form
                  className="composer"
                  onSubmit={(event) => void onSend(event, replyTarget?.id)}
                >
                  <input ref={imageInputRef} type="file" accept="image/*" hidden onChange={handleImageChange} />
                  <input
                    ref={documentInputRef}
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain,text/csv,application/zip"
                    hidden
                    onChange={handleDocumentChange}
                  />
                  <div className="composer-plus" ref={plusRef}>
                    <button className="plus-btn" type="button" aria-expanded={plusOpen} aria-label={t("إضافة: إيموجي، صورة، ملف، صوت، ذكاء اصطناعي", "Add: emoji, image, file, voice, AI")} title={t("إضافة", "Add")} disabled={isComposerDisabled} onClick={() => setPlusOpen((current) => !current)}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                    </button>
                    {plusOpen ? <div className="plus-menu" role="group" aria-label={t("أدوات الرسالة", "Message tools")}>
                  {activeConversation.channel === "whatsapp" && !activeConversation.windowExpired ? (
                    <button
                      className="attachment-button"
                      disabled={isComposerDisabled}
                      aria-label={t("إرسال قالب معتمد", "Send an approved template")}
                      title={t("إرسال قالب معتمد", "Send an approved template")}
                      type="button"
                      onClick={() => { setTemplatePanelOpen(true); setPlusOpen(false); }}
                    >
                      <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="3" /><path d="M8 8h8M8 12h8M8 16h5" /></svg>
                    </button>
                  ) : null}
                  <div className="emoji-picker-wrap" ref={emojiPickerRef}>
                    <button
                      className="attachment-button"
                      disabled={isComposerDisabled}
                      aria-label={t("إضافة إيموجي", "Add emoji")}
                      title={t("إضافة إيموجي", "Add emoji")}
                      aria-expanded={isEmojiPickerOpen}
                      aria-controls="conversation-emoji-picker"
                      type="button"
                      onClick={() => {
                        const shouldOpen = !isEmojiPickerOpen;
                        setIsEmojiPickerOpen(shouldOpen);
                        setEmojiSearch("");
                        if (shouldOpen) window.setTimeout(() => emojiSearchInputRef.current?.focus(), 0);
                      }}
                    >
                      <span className="emoji-trigger" aria-hidden="true">😊</span>
                    </button>
                    {isEmojiPickerOpen && !isComposerDisabled ? (
                      <div id="conversation-emoji-picker" className="emoji-picker" role="dialog" aria-label={t("اختيار إيموجي", "Choose an emoji")}>
                        <div className="emoji-category-tabs" role="tablist" aria-label={t("فئات الإيموجي", "Emoji categories")}>
                          {emojiCategories.map((category) => (
                            <button
                              key={category.id}
                              type="button"
                              className={emojiCategoryId === category.id && !emojiSearch ? "active" : ""}
                              role="tab"
                              aria-selected={emojiCategoryId === category.id && !emojiSearch}
                              aria-label={t(category.ar, category.en)}
                              title={t(category.ar, category.en)}
                              onClick={() => { setEmojiCategoryId(category.id); setEmojiSearch(""); }}
                            >
                              {category.icon}
                            </button>
                          ))}
                        </div>
                        <label className="emoji-search">
                          <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.5" /><path d="m16 16 4 4" /></svg>
                          <input
                            ref={emojiSearchInputRef}
                            value={emojiSearch}
                            onChange={(event) => setEmojiSearch(event.target.value)}
                            placeholder={t("بحث عن إيموجي", "Search emojis")}
                            aria-label={t("بحث عن إيموجي", "Search emojis")}
                          />
                        </label>
                        <p className="emoji-picker-title">{emojiSearch.trim() ? t("نتائج البحث", "Search results") : t(activeEmojiCategory.ar, activeEmojiCategory.en)}</p>
                        <div className="emoji-grid" role="menu">
                          {visibleEmojis.length ? visibleEmojis.map((emoji, index) => (
                            <button key={`${emoji}-${index}`} type="button" role="menuitem" onClick={() => handleEmojiSelect(emoji)}>
                              {emoji}
                            </button>
                          )) : <p className="emoji-empty">{t("لا توجد نتائج مطابقة", "No matching emojis")}</p>}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <button
                    className="attachment-button"
                    disabled={isComposerDisabled || composerMode === "note" || heldHere?.sending || recordingHere}
                    aria-label={t("إرفاق صورة", "Attach image")}
                    title={t("إرفاق صورة", "Attach image")}
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3" /><circle cx="9" cy="10" r="1.5" /><path d="m5 17 4.5-4 3.5 3 2.5-2 3.5 3" /></svg>
                  </button>
                  <button
                    className="attachment-button"
                    disabled={isComposerDisabled || composerMode === "note" || heldHere?.sending || recordingHere}
                    aria-label={t("إرفاق مستند", "Attach document")}
                    title={t("إرفاق مستند", "Attach document")}
                    type="button"
                    onClick={() => documentInputRef.current?.click()}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 12 5.5-5.5a3 3 0 0 1 4.2 4.2L11 18.4a5 5 0 0 1-7.1-7.1l8-8" /></svg>
                  </button>
                  <button
                    className={`attachment-button ${isRecording ? "recording" : ""}`}
                    disabled={isComposerDisabled || composerMode === "note" || (!isRecording && Boolean(heldHere))}
                    aria-label={isRecording ? t("إيقاف التسجيل", "Stop recording") : t("تسجيل صوت", "Record audio")}
                    title={isRecording ? t("إيقاف التسجيل", "Stop recording") : heldHere ? t("أرسل المرفق المنتظر أو ألغه أولًا", "Send or cancel the waiting attachment first") : t("تسجيل صوت", "Record audio")}
                    type="button"
                    onClick={handleAudioToggle}
                  >
                    {isRecording ? (
                      <span aria-hidden="true" className="stop-icon" />
                    ) : (
                      <svg aria-hidden="true" className="mic-icon" viewBox="0 0 24 24">
                        <path d="M12 14c1.7 0 3-1.3 3-3V6c0-1.7-1.3-3-3-3S9 4.3 9 6v5c0 1.7 1.3 3 3 3Z" />
                        <path d="M17 10v1a5 5 0 0 1-10 0v-1" />
                        <path d="M12 16v4" />
                        <path d="M8 20h8" />
                      </svg>
                    )}
                  </button>
                  {googleAiDisabled ? (
                    <span className="ai-channel-restriction">{activeConversation.channel === "linkedin" ? t("الذكاء الاصطناعي غير متاح لتعليقات لينكد إن", "AI is unavailable for LinkedIn comments") : t("الذكاء الاصطناعي غير متاح لمحادثات Google", "AI is unavailable for Google conversations")}</span>
                  ) : !aiEnabled ? null : (
                    <>
                      <button
                        className="attachment-button ai-suggest-button"
                        disabled={isComposerDisabled || isAiSuggesting}
                        aria-label={t("اقترح رد بالذكاء الاصطناعي", "Suggest an AI reply")}
                        title={t("اقترح رد بالذكاء الاصطناعي", "Suggest an AI reply")}
                        type="button"
                        onClick={handleSuggestReply}
                      >
                        {isAiSuggesting ? <span className="ai-suggest-spinner" aria-hidden="true" /> : <span aria-hidden="true">✨</span>}
                      </button>
                      <CustomSelect
                        className="ai-tool-select"
                        value={aiOperation}
                        onChange={(value) => setAiOperation(value as AiOperation)}
                        disabled={isAiSuggesting}
                        options={aiOperationOptions}
                      />
                      <label className="ai-autodraft-toggle" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }} title={t("يكتب مسودة رد تلقائيًا عند وصول رسالة جديدة من العميل، ويستهلك من رصيد AI", "Drafts a reply automatically when the customer writes; uses AI quota")}>
                        <input type="checkbox" checked={autoDraft} onChange={(event) => toggleAutoDraft(event.target.checked)} />
                        {t("مسودة تلقائية", "Auto-draft")}
                      </label>
                      {aiFeedback && aiFeedbackConversationId === activeConversation.id ? <p role="status" style={{ whiteSpace: "pre-wrap" }}>{aiFeedback}</p> : null}
                    </>
                  )}
                    </div> : null}
                  </div>
                  <div className="quick-reply-picker-wrap composer-message-wrap">
                    {shouldShowQuickReplySuggestions ? (
                      <div className="quick-reply-picker" role="menu" aria-label={t("الردود السريعة", "Quick replies")}>
                        {quickReplySuggestions.map((reply) => (
                          <button key={reply.id} type="button" onClick={() => handleQuickReplySelect(reply)}>
                            <b>{reply.shortcut}</b>
                            <span>{reply.text}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <textarea
                      ref={messageInputRef}
                      rows={1}
                      disabled={isComposerDisabled}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey && shouldShowQuickReplySuggestions && quickReplySuggestions[0]) {
                          event.preventDefault();
                          handleQuickReplySelect(quickReplySuggestions[0]);
                          return;
                        }

                        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || enterAddsNewLine()) return;

                        event.preventDefault();
                        event.currentTarget.form?.requestSubmit();
                      }}
                      onChange={(event) => onChangeMessage(event.target.value)}
                      aria-label={composerMode === "note" ? t("نص الملاحظة الخاصة", "Private note text") : t("نص الرسالة", "Message text")}
                      placeholder={isClosed ? t("المحادثة مغلقة", "This conversation is closed") : t("اكتب رسالتك هنا", "Type your message here")}
                      value={message}
                    />
                  </div>
                  <button className="btn primary" disabled={isComposerDisabled || isSending} aria-busy={isSending} type="submit">
                    {isSending ? t("جاري الإرسال...", "Sending...") : t("إرسال", "Send")}
                  </button>
                </form>
              </>
            )}
          </div>
        ) : (
          sideInner
        )}
          </>
        )}
      </section>
      {wide && hasActiveConversation ? sideInner : null}
    </section>
    </div>
  );
}
