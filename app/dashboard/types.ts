import type { CampaignStats } from "../../lib/campaign-metrics";
export type ViewKey =
  | "inbox"
  | "operations"
  | "analytics"
  | "contacts"
  | "tags"
  | "bot"
  | "ai"
  | "knowledgeBase"
  | "automations"
  | "campaigns"
  | "emailPromotions"
  | "segments"
  | "pipeline"
  | "adLinks"
  | "templates"
  | "quickReplies"
  | "workHours"
  | "reports"
  | "teams"
  | "employees"
  | "settings"
  | "integrations"
  | "developers"
  | "branding"
  | "catalog"
  | "branches";

export type ConversationStatus = "assigned" | "unassigned" | "closed";
export type ConversationFilter = "all" | ConversationStatus | "mine" | "unread" | "escalated";
export type ConversationChannel = "whatsapp" | "instagram" | "x" | "facebook" | "google_maps" | "website" | "telegram" | "email" | "tiktok" | "sms" | "youtube" | "linkedin" | "snapchat";
export type ConversationChannelFilter = "all" | ConversationChannel;
export type ChatPanel = "chat" | "profile";
export type ComposerMode = "reply" | "note";

export type MessageAttachment = {
  type: "image" | "audio" | "video" | "sticker" | "document";
  url: string;
  name: string;
  mimeType?: string;
};

export type Message = {
  id: string;
  direction: "in" | "out" | "note";
  text: string;
  time: string;
  createdAt?: string;
  author?: string;
  attachment?: MessageAttachment;
  source?: {
    type: string;
    id?: string;
    url?: string;
    label?: string;
  };
  replyTo?: {
    messageId?: string;
    text?: string;
    author?: string;
  };
  deliveryStatus?: "sent" | "delivered" | "read" | "failed";
  deliveryError?: string;
  transcript?: string;
};

export type Conversation = {
  id: string;
  customerId: string;
  channel: ConversationChannel;
  customer: string;
  phone: string;
  /** X customers: their @handle, shown under the display name. */
  handle?: string;
  initial: string;
  lastMessage: string;
  status: ConversationStatus;
  assignee: string;
  unread?: number;
  windowExpired?: boolean;
  lastActivityAt?: string;
  firstMessageTime?: string;
  lastMessageTime?: string;
  firstMessageAt?: string;
  lastMessageAt?: string;
  // Direction of the last real (non-note) message - "out" covers both an
  // employee's reply and a bot auto-reply, used to prefix the inbox list
  // preview (e.g. "أنت: ...") so it's visually distinguishable from the
  // customer's own last message.
  lastMessageDirection?: "in" | "out";
  tags: string[];
  messages: Message[];
  rating?: number;
  ratingEmployee?: string;
  pipelineStage?: PipelineStage;
  dealValue?: number;
  attrPageId?: string;
  attrLinkId?: string;
  attrButtonId?: string;
  attrReferrer?: string;
  attrUtmSource?: string;
  attrUtmMedium?: string;
  attrUtmCampaign?: string;
  attrUtmContent?: string;
  /** Multi-project accounts only: the project this conversation belongs to. */
  projectId?: string;
  projectName?: string;
  projectColor?: string;
  /** Multi-project accounts only: handed to this user from another project (they work this conversation and nothing else of that project). */
  crossProject?: boolean;
  /** The ad platform that brought this lead (from the captured ad source), when there is one. */
  adPlatform?: "meta" | "tiktok" | "snapchat" | "google" | "unknown";
  /** The ad / campaign / form name of that ad source. */
  adHeadline?: string;
  /** "form": the person filled a lead form (they are contacted); "contact": they wrote to us themselves. */
  leadKind?: "form" | "contact";
  // True only while the conversation's last message is still the exact
  // inbound message that triggered an SLA escalation (lib/response-sla.ts) -
  // an employee reply flips the last message to outbound, which clears this
  // automatically without needing a separate "resolved" write.
  isEscalated?: boolean;
};

/** The built-in stages; a workspace may add custom ones (lib/pipeline-stages.ts), so a stage is any string. */
export const pipelineStages = ["جديد", "مهتم", "مؤهل", "عرض سعر", "تم الحجز", "فاز", "خسر"] as const;
export type PipelineStage = string;
// Deal value only makes sense once there's an actual offer on the table.
export const pipelineStagesWithDealValue: PipelineStage[] = ["عرض سعر", "تم الحجز", "فاز", "خسر"];

export type Customer = {
  id: string;
  name: string;
  phone: string;
  initial: string;
  channels: ConversationChannel[];
  tags: string[];
  attrPageId?: string;
  attrLinkId?: string;
  attrButtonId?: string;
  attrReferrer?: string;
  attrUtmSource?: string;
  attrUtmMedium?: string;
  attrUtmCampaign?: string;
  attrUtmContent?: string;
};

export type MessageTemplate = {
  name: string;
  message: string;
  type?: "خدمة" | "تسويق";
  category?: "MARKETING" | "UTILITY" | "AUTHENTICATION";
  language?: string;
  status?: "معتمد" | "قيد المراجعة" | "مرفوض";
  headerType?: "NONE" | "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT";
  headerText?: string;
  headerMedia?: string;
  hasHeaderMediaSaved?: boolean;
  headerMediaUrl?: string;
  footer?: string;
  buttonType?: "NONE" | "QUICK_REPLY" | "URL" | "PHONE";
  buttonText?: string;
  buttonPhone?: string;
  buttonUrl?: string;
  metaId?: string;
  syncedAt?: string;
  lastUsed?: string;
  /** Set for a multi-card (carousel) template: how many cards it has. */
  carouselCards?: number;
};

export type NavItem = {
  key: ViewKey;
  label: string;
};

export type Employee = {
  id: string;
  name: string;
  role: "مالك الحساب" | "مشرف" | "موظف دعم";
  status: "متصل" | "مشغول" | "غير متصل";
  permissions: string;
  email: string;
  initial: string;
  hasAccount?: boolean;
  pendingActivation?: boolean;
  disabled?: boolean;
  lastLoginAt?: string;
  lastLoginIp?: string;
};

export type Team = {
  id: string;
  name: string;
  /** The first supervisor. */
  lead: string;
  /** Every supervisor, the first one included. */
  leads: string[];
  memberIds: string[];
  routing: "تلقائي بالتساوي" | "يدوي";
};

export type Tag = {
  id: string;
  name: string;
  color: string;
  description: string;
};

export type KnowledgeBaseEntry = {
  id: string;
  question: string;
  answer: string;
  createdAt: string;
  updatedAt: string;
};

export type Segment = {
  id: string;
  name: string;
  tagNames: string[];
  inactiveDays: number;
  sourceCampaignId: string;
  engagementBucket: "" | "notOpened" | "opened" | "clicked";
  engagementDateFrom: string;
  engagementDateTo: string;
  engagementClickCount: number;
  recipientCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ApiKeySummary = {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string;
};

export type WebhookSummary = {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
};

export type WebhookDeliverySummary = {
  id: string;
  event: string;
  httpStatus: number;
  success: boolean;
  createdAt: string;
};

export type QuickReply = {
  id: string;
  shortcut: string;
  text: string;
  team: string;
  usage: number;
  autoGenerated?: boolean;
};

export type AutomationRule = {
  id: string;
  name: string;
  description: string;
  trigger?: string;
  action?: string;
  target?: string;
  delayMinutes?: number;
  conditions?: Array<{
    field: string;
    operator: string;
    value: string;
  }>;
  actions?: Array<{
    type: string;
    target: string;
    caption?: string;
    mediaName?: string;
  }>;
  createdAt: string;
  enabled: boolean;
};

export type Campaign = {
  id: string;
  name: string;
  sent: number;
  total: number;
  progress: string;
  status: "الحملة أنجزت" | "قيد الإرسال" | "مجدولة" | "ملغاة" | "مؤرشفة";
  updatedAt: string;
  hasHeaderMedia?: boolean;
  recurrenceId?: string;
  channel?: string;
  templateName?: string;
  /** ISO time a scheduled campaign is due. */
  scheduledAt?: string;
  /** When the first message of this campaign was sent. */
  sentAt?: string;
  description?: string;
  tags?: string[];
  /** Real counts read from the recipient rows (lib/campaign-stats.ts). */
  stats?: CampaignStats;
  /** Riyals spent on the messages this campaign sent. */
  cost?: number;
};

export type EmailCampaignSummary = {
  id: string;
  name: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  bodyHtml: string;
  ctaText: string;
  ctaUrl: string;
  audienceMode: string;
  audience: {
    mode?: string;
    tagNames?: string[];
    conversationStatus?: string;
    channel?: string;
    customerIds?: string[];
  };
  scheduledAt: string;
  status: "draft" | "scheduled" | "sending" | "sent" | "failed" | "cancelled";
  analytics: {
    totalRecipients: number;
    sentCount: number;
    deliveredCount: number;
    openCount: number;
    clickCount: number;
    bounceCount: number;
    unsubscribeCount: number;
  };
  createdAt: string;
  updatedAt: string;
};

export type WorkSchedule = {
  id: string;
  team: string;
  days: string;
  start: string;
  end: string;
  status: "نشط" | "متوقف";
  holidays: "مفعلة" | "غير مفعلة";
};

export type DashboardUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  tenantId: string;
  profileLogo?: string;
  lastLoginAt?: string;
  twoFactorEnabled?: number;
};

export type IntegrationSettings = {
  id: string;
  tenantId: string;
  provider: "whatsapp_cloud" | "instagram" | "facebook" | "telegram" | "x" | "google_maps" | "email" | "website" | "tiktok" | "taqnyat" | "gmail" | "youtube" | "linkedin" | "snapchat" | "meta_leads" | "external";
  status: "connected" | "not_connected" | "pending";
  businessName: string;
  wabaName: string;
  phoneNumber: string;
  phoneNumberId: string;
  wabaId: string;
  appId: string;
  configId: string;
  verifyToken: string;
  accessToken: string;
  xConsumerKey: string;
  xConsumerSecret: string;
  xBearerToken: string;
  xAccessToken: string;
  xAccessTokenSecret: string;
  googleAccountId: string;
  googleLocationId: string;
  googleRefreshToken: string;
  youtubeChannelId: string;
  youtubeChannelTitle: string;
  youtubeRefreshToken: string;
  youtubeTokenExpiresAt: string;
  youtubeCommentsSyncedAt: string;
  linkedinOrgId: string;
  linkedinOrgName: string;
  linkedinRefreshToken: string;
  linkedinTokenExpiresAt: string;
  linkedinCommentsSyncedAt: string;
  leadAdsEnabled: number;
  leadWelcomeTemplateName: string;
  snapchatAdAccountId: string;
  snapchatOrganizationId: string;
  snapchatOrgName: string;
  snapchatRefreshToken: string;
  snapchatTokenExpiresAt: string;
  snapchatLeadsSyncedAt: string;
  whatsappPaymentIssueAt: string;
  webhookUrl: string;
  updatedAt: string;
};
