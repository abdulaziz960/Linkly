import { randomUUID } from "crypto";
import { assignConversationToProjectEmployee, isProjectEmployeeTarget, PROJECT_EMPLOYEE_PREFIX } from "./workspaces/assign";
import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { getMenuTrail, pushMenu, setMenuTrail } from "./bot-trail";
import { isWhatsAppReplyWindowExpired, sendWhatsAppTextMessage, sendWhatsAppInteractiveMessage, sendWhatsAppUploadedMedia } from "./whatsapp-send";
import { loadAutomationMedia } from "./automation-media";
import { sendTelegramTextMessage } from "./telegram-send";
import { sendInstagramTextMessage } from "./instagram-send";
import { sendFacebookTextMessage } from "./facebook-send";
import { sendXTextMessage } from "./x-send";
import { sendWebsiteTextMessage } from "./website-send";
import { pickTeamAssignee } from "./automation-engine";
import { checkOffHoursAutoReply } from "./work-hours";
import { findBestKbMatch, findKbContext } from "./knowledge-base";
import { AI_NO_ANSWER } from "./ai-provider";
import { runWorkspaceAi } from "./workspace-ai";
import { logAssignmentMessage } from "./conversation-system-messages";
import { isEmployeeUnavailable } from "./crm-assignment";
import { handleCatalogReply, openCatalog, type CatalogCtx } from "./catalog-bot";
import { isArrivalMessage, recordArrival } from "./catalog-arrival";
import { handleBranchReply, startBranchStep, type BranchCtx, type Coordinates } from "./branch-bot";
import { CLINIC_WAITING, clinicSessionStartedAt, endClinicSession, handleClinicReply, isClinicAction, startClinicBooking, type ClinicCtx } from "./clinic-bot";

export type BotChannel = "whatsapp" | "telegram" | "instagram" | "facebook" | "x" | "website";

export const botChannels: BotChannel[] = ["whatsapp", "telegram", "instagram", "facebook", "x", "website"];

export type BotListOption = { id: string; label: string; next: string | null };

// Every step type has its own content shape, stored as JSON in the DB. Steps
// link to each other by id (set by dragging a connector on the canvas), not
// by typing another step's name - that removes an entire class of typo bugs
// where a branch silently went nowhere because the target name didn't match.
export type BotNodeContent =
  | { kind: "message"; text: string; next: string | null }
  | { kind: "list"; text: string; options: BotListOption[]; navOptions?: boolean }
  | { kind: "team"; teamName: string }
  | { kind: "employee"; employeeName: string }
  | { kind: "close"; text: string }
  | { kind: "knowledgeBase"; noMatchText: string; next: string | null }
  // Fully autonomous - answers with the tenant's own "مساعد AI" (see
  // lib/workspace-ai.ts) instead of a human approving a suggestion first.
  // `next` only fires when the AI has nothing to say (disabled, no key,
  // over its usage limit) - a fallback route, e.g. to a human/team node.
  // A successful answer keeps the conversation "waiting" at this same node
  // (see runChannelBot) so every further customer message gets answered by
  // AI too, instead of running once and going silent.
  | { kind: "aiReply"; next: string | null }
  // Shows the tenant's product catalog and walks the customer through
  // choosing and buying (lib/catalog-bot.ts). Like a list step it stays
  // "waiting" here while the customer browses; `next` is where a customer
  // who taps "التحدث مع موظف" (or finds no products) is sent, e.g. a team
  // node - with no connection they're simply put back in the agents' queue.
  | { kind: "catalog"; text: string; next: string | null }
  // Asks the customer to share their location and replies with the nearest
  // of the tenant's branches (lib/branch-bot.ts). `text` is the request
  // message; `next` runs after the customer got their branch (or when the
  // tenant has no branches yet).
  | { kind: "branch"; text: string; next: string | null }
  // The customer books a clinic appointment themselves: specialty, doctor, day,
  // time (lib/clinic-bot.ts). Stays "waiting" here while they choose; `next`
  // runs after the booking, or at once when there is nothing to book.
  | { kind: "booking"; text: string; next: string | null }
  // A picture or video the workspace uploaded (lib/automation-media.ts) with an
  // optional caption; sent on WhatsApp, other channels get the caption as text.
  | { kind: "media"; mediaId: string; mediaName: string; caption: string; next: string | null };

export type BotNodeInput = {
  id?: string;
  type: string;
  title: string;
  content: BotNodeContent;
  x?: number;
  y?: number;
};

export type BotNode = {
  id: string;
  type: string;
  title: string;
  content: BotNodeContent;
  x: number;
  y: number;
};

const BOT_AUTHOR = "الرد الآلي";

/**
 * Authors of outbound messages that are not a person on the team: the bot, system notes, the platform, and the
 * messages the workspace's own rules send (automation rules, the rating survey, the off-hours reply). A team
 * member answering is what makes the AI step stay quiet, so none of these may count as one.
 * The names mirror AUTOMATION_AUTHOR (automation-engine), RATING_AUTHOR (conversation-rating) and
 * OFF_HOURS_AUTHOR (work-hours); they are written out here because those modules import this one.
 */
const NON_HUMAN_AUTHORS = new Set(["", BOT_AUTHOR, "نظام", "Linkly", "Google Business", "الأتمتة", "نظام التقييم", "رد آلي - خارج أوقات الدوام"]);

export function isHumanAuthor(author: string | null | undefined): boolean {
  return !NON_HUMAN_AUTHORS.has((author ?? "").trim());
}

/** True once a team member has replied in this conversation (since `since`, when given); the AI step must then stay quiet. */
export async function humanHasJoined(conversationId: string, since?: string): Promise<boolean> {
  const replies = await prisma.message.findMany({ where: { conversationId, direction: "out", ...(since ? { createdAt: { gte: since } } : {}) }, select: { author: true }, take: 200 });
  return replies.some((reply) => isHumanAuthor(reply.author));
}
const LIST_NODE_TYPES = new Set(["إرسال قائمة قصيرة", "إرسال قائمة طويلة"]);
const MESSAGE_NODE_TYPE = "إرسال رسالة";
const TEAM_NODE_TYPE = "تحويل لفريق";
const EMPLOYEE_NODE_TYPE = "تحويل لموظف";
const CLOSE_NODE_TYPE = "إغلاق المحادثة";
const KNOWLEDGE_BASE_NODE_TYPE = "رد من قاعدة المعرفة";
const NAV_BACK = "رجوع";
const NAV_MAIN = "القائمة الرئيسية";
const AI_REPLY_NODE_TYPE = "رد AI تلقائي";
const CATALOG_NODE_TYPE = "عرض الكتالوج";
const TRACK_ORDER_NODE_TYPE = "تتبع الطلب";
const BRANCH_NODE_TYPE = "أقرب فرع";
const BOOKING_NODE_TYPE = "حجز موعد";
const MEDIA_NODE_TYPES: Record<string, "image" | "video" | "document"> = { "إرسال صورة": "image", "إرسال فيديو": "video", "إرسال مستند": "document" };

function settingsId(tenantId: string, channel: BotChannel) {
  return `bot-settings-${tenantId}-${channel}`;
}

/** The flow steps where the AI keeps answering: a conversation waiting on one of them is in its hands. */
export async function aiReplyNodeIds(tenantId: string): Promise<Set<string>> {
  const rows = await prisma.botNode.findMany({ where: { tenantId, type: AI_REPLY_NODE_TYPE }, select: { id: true } });
  return new Set(rows.map((row) => row.id));
}

export async function getBotSettings(tenantId = "tenant-demo", channel: BotChannel = "whatsapp") {
  await ensureSchema();
  const row = await prisma.botSettings.findUnique({ where: { id: settingsId(tenantId, channel) } });
  return { enabled: row ? row.enabled === 1 : false };
}

export function isBotChannel(channel: string): channel is BotChannel {
  return (botChannels as string[]).includes(channel);
}

// A brand-new conversation should start closed (handled by the bot, not
// waiting on an agent) only when the channel actually has a bot enabled
// with a real flow attached - otherwise it would open as "closed" with
// nothing ever running to reopen it, hiding the conversation from every
// agent for no reason.
export async function shouldStartConversationClosed(tenantId: string, channel: string) {
  if (!isBotChannel(channel)) return false;
  const settings = await getBotSettings(tenantId, channel);
  if (!settings.enabled) return false;
  const nodes = await getBotNodes(tenantId, channel);
  return nodes.length > 0;
}

export async function setBotEnabled(tenantId: string, channel: BotChannel, enabled: boolean) {
  await ensureSchema();
  const id = settingsId(tenantId, channel);
  await prisma.botSettings.upsert({
    where: { id },
    update: { enabled: enabled ? 1 : 0, updatedAt: new Date().toISOString() },
    create: {
      id,
      tenantId,
      channel,
      enabled: enabled ? 1 : 0,
      updatedAt: new Date().toISOString()
    }
  });
}

// Reads content saved before the id-based redesign, where a list's options
// carried a target *title* ("label => step name") and message/close nodes
// were just the raw text. Old data degrades gracefully: unresolved targets
// just come back as next: null (the step stops there) instead of crashing.
function parseLegacyContent(type: string, raw: string, allNodes: Array<{ id: string; title: string }>): BotNodeContent {
  const findIdByTitle = (title: string) => allNodes.find((node) => node.title === title)?.id || null;

  if (LIST_NODE_TYPES.has(type)) {
    const options = raw
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [label, targetTitle] = line.split("=>").map((part) => part.trim());
        return { id: randomUUID(), label: label || line, next: targetTitle ? findIdByTitle(targetTitle) : null };
      });
    return { kind: "list", text: "", options };
  }

  if (type === TEAM_NODE_TYPE) {
    return { kind: "team", teamName: raw.trim() };
  }

  if (type === CLOSE_NODE_TYPE) {
    return { kind: "close", text: raw };
  }

  return { kind: "message", text: raw, next: null };
}

function parseNodeContent(type: string, raw: string, allNodes: Array<{ id: string; title: string }>): BotNodeContent {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && typeof parsed.kind === "string") {
      return parsed as BotNodeContent;
    }
  } catch {
    // Not JSON - this is pre-redesign data, fall through to the legacy parser.
  }
  return parseLegacyContent(type, raw, allNodes);
}

export async function getBotNodes(tenantId = "tenant-demo", channel: BotChannel = "whatsapp"): Promise<BotNode[]> {
  await ensureSchema();
  const rows = await prisma.botNode.findMany({ where: { tenantId, channel }, orderBy: { position: "asc" } });
  const titleLookup = rows.map((row) => ({ id: row.id, title: row.title }));
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    content: parseNodeContent(row.type, row.content, titleLookup),
    x: row.canvasX,
    y: row.canvasY
  }));
}

function remapNodeLinks(content: BotNodeContent, idMap: Map<string, string>): BotNodeContent {
  if (content.kind === "message" || content.kind === "knowledgeBase" || content.kind === "aiReply" || content.kind === "catalog" || content.kind === "branch" || content.kind === "booking" || content.kind === "media") {
    return { ...content, next: content.next ? idMap.get(content.next) || content.next : null };
  }
  if (content.kind === "list") {
    return {
      ...content,
      options: content.options.map((option) => ({
        ...option,
        next: option.next ? idMap.get(option.next) || option.next : null
      }))
    };
  }
  return content;
}

// Upserts by id so a step's id survives every save (dragging it, editing a
// sibling, adding a new step) - the canvas's connector lines reference these
// ids directly, so an id that changed on every save would silently break
// every connection pointing at that step.
export async function saveBotNodes(tenantId: string, channel: BotChannel, nodes: BotNodeInput[]) {
  await ensureSchema();
  await prisma.$transaction(async (tx) => {
    const existingIds = new Set((await tx.botNode.findMany({ where: { tenantId, channel }, select: { id: true } })).map((row) => row.id));
    const idMap = new Map<string, string>();
    for (const node of nodes) {
      const requestedId = node.id || `local-${randomUUID()}`;
      idMap.set(requestedId, existingIds.has(requestedId) ? requestedId : `bot-node-${tenantId}-${channel}-${randomUUID()}`);
    }
    const keepIds: string[] = [];
    let position = 0;

    for (const node of nodes) {
      const title = node.title.trim() || node.type;
      const requestedId = node.id || "";
      const id = idMap.get(requestedId) || `bot-node-${tenantId}-${channel}-${randomUUID()}`;
      const content = remapNodeLinks(node.content, idMap);
      keepIds.push(id);

      await tx.botNode.upsert({
        where: { id },
        update: {
          position,
          type: node.type,
          title,
          content: JSON.stringify(content),
          canvasX: node.x ?? 0,
          canvasY: node.y ?? 0
        },
        create: {
          id,
          tenantId,
          channel,
          position,
          type: node.type,
          title,
          content: JSON.stringify(content),
          canvasX: node.x ?? 0,
          canvasY: node.y ?? 0,
          createdAt: new Date().toISOString()
        }
      });
      position += 1;
    }

    await tx.botNode.deleteMany({ where: { tenantId, channel, id: { notIn: keepIds.length ? keepIds : ["__none__"] } } });
  });
}

function matchListReply(node: BotNode, incomingText: string): string | null {
  if (node.content.kind !== "list") return null;
  const trimmed = incomingText.trim();

  const numeric = /^\d+$/.test(trimmed) ? Number(trimmed) : null;
  if (numeric && node.content.options[numeric - 1]?.next) return node.content.options[numeric - 1].next;

  const byLabel = node.content.options.find((option) =>
    option.next && (trimmed.includes(option.label) || option.label.includes(trimmed))
  );
  return byLabel?.next || null;
}

function formatListMessage(node: BotNode): string {
  if (node.content.kind !== "list") return "";
  const numbered = node.content.options.map((option, index) => `${index + 1}. ${option.label}`).join("\n");
  return numbered ? `${node.content.text}\n${numbered}` : node.content.text;
}

type BotPersonalization = { customerName?: string; customerPhone?: string };

function friendlyCustomerName(value?: string, phone?: string) {
  const name = (value || "").trim();
  if (!name || name === phone || /^عميل\s+\S+$/i.test(name)) return "عميلنا";
  return name;
}

/** Fills {{name}} / {{phone}} (and their Arabic and long forms) with the customer's own details. */
export function renderBotVariables(text: string, variables: BotPersonalization = {}) {
  const name = friendlyCustomerName(variables.customerName, variables.customerPhone);
  const phone = (variables.customerPhone || "").trim();
  return text
    .replace(/\{\{\s*(?:name|customer_name|customer\.name|اسم_العميل)\s*\}\}/gi, name)
    .replace(/\{\{\s*(?:phone|customer_phone|customer\.phone|جوال_العميل)\s*\}\}/gi, phone);
}

// WhatsApp gets real tappable reply buttons (up to 3 options) or a native
// list picker (up to 10 options) instead of a plain-text "1. option"
// message. A "قائمة قصيرة" step still renders as buttons at 3 options or
// fewer, but upgrades to the list picker instead of silently degrading to
// plain text the moment it grows past 3 - only WhatsApp lists past 10
// options, and other channels, fall back to the plain-text rendering.
async function sendBotList(channel: BotChannel, node: BotNode, args: { tenantId: string; conversationId: string; recipientId: string } & BotPersonalization) {
  if (node.content.kind !== "list") return { ok: false };
  const bodyText = renderBotVariables(node.content.text, args);
  const displayText = renderBotVariables(formatListMessage(node), args);

  if (channel === "whatsapp" && node.content.options.length >= 1) {
    const isExplicitLongList = node.type === "إرسال قائمة طويلة";
    const useButtons = !isExplicitLongList && node.content.options.length <= 3;
    const fitsNative = node.content.options.length <= 10;
    if (fitsNative) {
      const result = await sendWhatsAppInteractiveMessage({
        tenantId: args.tenantId,
        conversationId: args.conversationId,
        to: args.recipientId,
        bodyText,
        options: node.content.options.map((option) => option.label),
        kind: useButtons ? "button" : "list",
        listButtonLabel: "اختر",
        displayText,
        author: BOT_AUTHOR
      });
      if (result.ok) return result;
    }
  }

  return sendBotText(channel, { ...args, text: displayText });
}

export async function sendBotText(channel: BotChannel, args: { tenantId: string; conversationId: string; recipientId: string; text: string; author?: string } & BotPersonalization) {
  const author = args.author ?? BOT_AUTHOR;
  const text = renderBotVariables(args.text, args);
  if (channel === "whatsapp") {
    // A free-text send outside WhatsApp's 24h customer-service window is
    // guaranteed to be rejected by Meta (error 131047, "Re-engagement
    // message") - unlike a manual reply, there's no user watching to notice
    // and switch to a template, so skip the doomed call instead of leaving
    // a confusing "failed" message in the thread.
    if (await isWhatsAppReplyWindowExpired(args.conversationId, false)) {
      return { ok: false as const, skipped: true, error: "WHATSAPP_WINDOW_EXPIRED" };
    }
    return sendWhatsAppTextMessage({
      tenantId: args.tenantId,
      conversationId: args.conversationId,
      to: args.recipientId,
      text,
      author
    });
  }

  if (channel === "telegram") {
    return sendTelegramTextMessage({
      tenantId: args.tenantId,
      conversationId: args.conversationId,
      chatId: args.recipientId,
      text,
      author
    });
  }

  if (channel === "instagram") {
    return sendInstagramTextMessage({
      tenantId: args.tenantId,
      conversationId: args.conversationId,
      recipientId: args.recipientId,
      text,
      author
    });
  }

  if (channel === "facebook") {
    return sendFacebookTextMessage({
      tenantId: args.tenantId,
      conversationId: args.conversationId,
      recipientId: args.recipientId,
      text,
      author
    });
  }

  if (channel === "x") {
    return sendXTextMessage({
      tenantId: args.tenantId,
      conversationId: args.conversationId,
      recipientId: args.recipientId,
      text,
      author
    });
  }

  return sendWebsiteTextMessage({
    conversationId: args.conversationId,
    text,
    author
  });
}

const AI_REPLY_BOT_USER_ID = "bot-ai-reply";

async function getAiReplyText(tenantId: string, conversationId: string): Promise<string | null> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { customer: true }
  });
  if (!conversation) return null;

  const messages = await prisma.message.findMany({
    where: { conversationId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { direction: true, text: true },
    take: 50
  });

  // Customer-facing and sent without review, so it may only answer from the
  // tenant's own knowledge base. No relevant entry means no model call at
  // all: returning null hands the chat on (the node's `next`) to a person
  // instead of letting the model guess a price or policy.
  const recentCustomerText = messages.filter((message) => message.direction === "in").slice(0, 2).map((message) => message.text).join("\n");
  const knowledge = await findKbContext(tenantId, recentCustomerText);
  if (!knowledge.length) return null;

  const result = await runWorkspaceAi(tenantId, AI_REPLY_BOT_USER_ID, conversationId, {
    messages: messages.reverse().map((message) => ({ direction: message.direction as "in" | "out" | "note", text: message.text })),
    customerName: conversation.customer.name,
    language: "ar",
    operation: "reply",
    knowledge,
    knowledgeOnly: true
  });

  const text = result.suggestion?.trim();
  if (!text || text.includes(AI_NO_ANSWER)) return null;
  return text;
}

function branchContext(channel: BotChannel, ctx: { tenantId: string; conversationId: string; recipientId: string } & BotPersonalization): BranchCtx {
  return {
    channel,
    tenantId: ctx.tenantId,
    conversationId: ctx.conversationId,
    recipientId: ctx.recipientId,
    sendText: (text) => sendBotText(channel, { ...ctx, text })
  };
}

function catalogContext(channel: BotChannel, ctx: { tenantId: string; conversationId: string; recipientId: string } & BotPersonalization): CatalogCtx {
  return {
    channel,
    tenantId: ctx.tenantId,
    conversationId: ctx.conversationId,
    recipientId: ctx.recipientId,
    sendText: (text) => sendBotText(channel, { ...ctx, text })
  };
}

function clinicContext(channel: BotChannel, ctx: { tenantId: string; conversationId: string; recipientId: string } & BotPersonalization): ClinicCtx {
  return {
    channel,
    tenantId: ctx.tenantId,
    conversationId: ctx.conversationId,
    recipientId: ctx.recipientId,
    customerName: ctx.customerName,
    customerPhone: ctx.customerPhone,
    sendText: (text) => sendBotText(channel, { ...ctx, text })
  };
}

/** A booking chat asked for a person: the conversation goes back to the team's queue and the customer is told. */
async function handClinicChatToTeam(channel: BotChannel, ctx: { tenantId: string; conversationId: string; recipientId: string }) {
  await prisma.conversation.updateMany({ where: { id: ctx.conversationId, status: "closed" }, data: { status: "unassigned", assignee: "بدون موظف" } });
  await sendBotText(channel, { ...ctx, text: "تم تحويلك لأحد موظفينا، سيتواصل معك قريبًا." });
}

// Runs a single step, then follows its explicit "next" connection (drawn on
// the canvas) rather than falling through array order - a step with no
// outgoing connection simply stops there instead of guessing.
async function executeFrom(
  channel: BotChannel,
  nodes: BotNode[],
  startId: string,
  ctx: { tenantId: string; conversationId: string; recipientId: string; incomingText?: string; replyId?: string; location?: Coordinates } & BotPersonalization
) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  let currentId: string | null = startId;
  let guard = 0;

  while (currentId && guard < nodes.length + 1) {
    guard += 1;
    const node: BotNode | undefined = byId.get(currentId);
    if (!node) break;

    if (node.type === MESSAGE_NODE_TYPE && node.content.kind === "message") {
      await sendBotText(channel, { ...ctx, text: node.content.text });
      currentId = node.content.next;
      continue;
    }

    // "تتبع الطلب": the status of the customer's own orders (catalog, then the connected store); the step's text is what they get when they have none.
    if (node.type === TRACK_ORDER_NODE_TYPE && node.content.kind === "message") {
      const { buildCustomerTrackingReply } = await import("./order-tracking");
      const reply = await buildCustomerTrackingReply(ctx.tenantId, ctx.conversationId, "");
      // No catalog order: a connected store (Salla...) answers with the customer's store orders, or asks for the order number.
      const storeAnswered = !reply && channel === "whatsapp" && (await import("./store-engine").then(({ answerStoreOrderTracking }) => answerStoreOrderTracking({ tenantId: ctx.tenantId, conversationId: ctx.conversationId, phone: ctx.recipientId })));
      if (!storeAnswered) await sendBotText(channel, { ...ctx, text: reply ?? (node.content.text.trim() || "لا توجد طلبات سابقة لك في هذه المحادثة.") });
      currentId = node.content.next;
      continue;
    }

    if (MEDIA_NODE_TYPES[node.type] && node.content.kind === "media") {
      const media = node.content.mediaId ? await loadAutomationMedia(ctx.tenantId, node.content.mediaId) : null;
      const caption = node.content.caption.trim();
      if (media && media.kind === MEDIA_NODE_TYPES[node.type] && channel === "whatsapp") {
        // Same guard as sendBotText: free-form media outside the 24h window is rejected by Meta.
        if (!(await isWhatsAppReplyWindowExpired(ctx.conversationId, false))) {
          await sendWhatsAppUploadedMedia({
            tenantId: ctx.tenantId,
            conversationId: ctx.conversationId,
            to: ctx.recipientId,
            kind: media.kind,
            dataUrl: media.dataUrl,
            mimeType: media.mimeType,
            fileName: media.name,
            caption: renderBotVariables(caption, ctx),
            author: BOT_AUTHOR
          });
        }
      } else if (caption) {
        await sendBotText(channel, { ...ctx, text: caption });
      }
      currentId = node.content.next;
      continue;
    }

    if (LIST_NODE_TYPES.has(node.type) && node.content.kind === "list") {
      // A menu with "رجوع" / "القائمة الرئيسية" gets those two rows - except the main menu itself, which has nowhere to go back to.
      const trail = await getMenuTrail(ctx.conversationId);
      const withNav = Boolean(node.content.navOptions) && trail.length > 0 && trail[0] !== node.id;
      const shown: BotNode = withNav
        ? { ...node, content: { ...node.content, options: [...node.content.options, { id: "__nav_back", label: NAV_BACK, next: null }, { id: "__nav_main", label: NAV_MAIN, next: null }] } }
        : node;
      await sendBotList(channel, shown, ctx);
      await pushMenu(ctx.conversationId, node.id);
      await prisma.conversation.update({
        where: { id: ctx.conversationId },
        data: { botWaitingNodeId: node.id }
      });
      return;
    }

    if (node.type === TEAM_NODE_TYPE && node.content.kind === "team") {
      const teamName = node.content.teamName.trim();
      const team = teamName
        ? await prisma.team.findFirst({
            where: { name: teamName, tenantId: ctx.tenantId },
            include: { members: { include: { employee: true } } }
          })
        : null;
      const assignee = await pickTeamAssignee(team, ctx.tenantId);
      await prisma.conversation.update({
        where: { id: ctx.conversationId },
        data: { status: assignee ? "assigned" : "unassigned", assignee: assignee || teamName || "بدون موظف", botWaitingNodeId: "" }
      });
      await logAssignmentMessage({ conversationId: ctx.conversationId, tenantId: ctx.tenantId, assignee: assignee || teamName, assignedBy: "" });
      return;
    }

    if (node.type === EMPLOYEE_NODE_TYPE && node.content.kind === "employee" && isProjectEmployeeTarget(node.content.employeeName.trim())) {
      // An employee of another project of the same account (multi-project accounts only).
      await assignConversationToProjectEmployee({ tenantId: ctx.tenantId, conversationId: ctx.conversationId, employeeId: node.content.employeeName.trim().slice(PROJECT_EMPLOYEE_PREFIX.length), assignedBy: "" })
        .catch((error) => console.error("Auto-reply: handing over to another project failed", error));
      await prisma.conversation.updateMany({ where: { id: ctx.conversationId }, data: { botWaitingNodeId: "" } });
      return;
    }

    if (node.type === EMPLOYEE_NODE_TYPE && node.content.kind === "employee") {
      const employeeName = node.content.employeeName.trim();
      const found = employeeName
        ? await prisma.employee.findFirst({ where: { name: employeeName, tenantId: ctx.tenantId } })
        : null;
      const employee = found && !(await isEmployeeUnavailable(ctx.tenantId, found.id, { allowSupervisor: true })) ? found : null;
      await prisma.conversation.update({
        where: { id: ctx.conversationId },
        data: { status: employee ? "assigned" : "unassigned", assignee: employee?.name || "بدون موظف", botWaitingNodeId: "" }
      });
      await logAssignmentMessage({ conversationId: ctx.conversationId, tenantId: ctx.tenantId, assignee: employee?.name || "", assignedBy: "" });
      return;
    }

    if (node.type === KNOWLEDGE_BASE_NODE_TYPE && node.content.kind === "knowledgeBase") {
      const match = await findBestKbMatch(ctx.tenantId, ctx.incomingText || "");
      await sendBotText(channel, { ...ctx, text: match ? match.answer : node.content.noMatchText });
      currentId = node.content.next;
      continue;
    }

    if (node.type === CATALOG_NODE_TYPE && node.content.kind === "catalog") {
      const shown = await openCatalog(catalogContext(channel, ctx), node.content.text);
      if (shown) {
        await prisma.conversation.update({
          where: { id: ctx.conversationId },
          data: { botWaitingNodeId: node.id }
        });
        return;
      }
      currentId = node.content.next;
      continue;
    }

    if (node.type === BRANCH_NODE_TYPE && node.content.kind === "branch") {
      const state = await startBranchStep(branchContext(channel, ctx), renderBotVariables(node.content.text, ctx), ctx.location);
      if (state === "waiting") {
        await prisma.conversation.update({ where: { id: ctx.conversationId }, data: { botWaitingNodeId: node.id } });
        return;
      }
      currentId = node.content.next;
      continue;
    }

    if (node.type === BOOKING_NODE_TYPE && node.content.kind === "booking") {
      // Shown, so the flow waits here while the customer chooses.
      if (await startClinicBooking(clinicContext(channel, ctx), renderBotVariables(node.content.text, ctx))) {
        await prisma.conversation.update({ where: { id: ctx.conversationId }, data: { botWaitingNodeId: node.id } });
        return;
      }
      currentId = node.content.next;
      continue;
    }

    if (node.type === AI_REPLY_NODE_TYPE && node.content.kind === "aiReply") {
      const suggestion = await getAiReplyText(ctx.tenantId, ctx.conversationId);
      if (suggestion) {
        await sendBotText(channel, { ...ctx, text: suggestion });
        // Stays "waiting" here (not advancing to `next`) so every further
        // customer message keeps getting answered by AI too, the same way
        // a list node waits for the customer's tap instead of the flow
        // continuing on its own.
        await prisma.conversation.update({
          where: { id: ctx.conversationId },
          data: { botWaitingNodeId: node.id }
        });
        return;
      }
      currentId = node.content.next;
      continue;
    }

    if (node.type === CLOSE_NODE_TYPE && node.content.kind === "close") {
      if (node.content.text.trim()) {
        await sendBotText(channel, { ...ctx, text: node.content.text });
      }
      await prisma.conversation.update({
        where: { id: ctx.conversationId },
        data: { status: "closed", botWaitingNodeId: "" }
      });
      return;
    }

    // Unrecognized/mismatched content shape - stop rather than loop forever.
    break;
  }

  await prisma.conversation.update({
    where: { id: ctx.conversationId },
    data: { botWaitingNodeId: "" }
  });

  // The flow ended after an answer that came from a menu with navigation: offer the way back.
  const trail = await getMenuTrail(ctx.conversationId);
  const origin = trail.length ? byId.get(trail[trail.length - 1]) : undefined;
  if (origin?.content.kind === "list" && origin.content.navOptions && trail.length > 0 && trail[0] !== origin.id) {
    const prompt = "هل تحتاج شيئًا آخر؟";
    if (channel === "whatsapp") {
      if (!(await isWhatsAppReplyWindowExpired(ctx.conversationId, false))) {
        await sendWhatsAppInteractiveMessage({ tenantId: ctx.tenantId, conversationId: ctx.conversationId, to: ctx.recipientId, bodyText: prompt, options: [NAV_BACK, NAV_MAIN], kind: "button", listButtonLabel: "اختر", displayText: prompt, author: BOT_AUTHOR });
      }
    } else {
      await sendBotText(channel, { ...ctx, text: `${prompt}\nاكتب: ${NAV_BACK} أو ${NAV_MAIN}` });
    }
  }
}

/** "رجوع" / "القائمة الرئيسية": re-shows the previous menu or the first one. True when the reply was a navigation request. */
async function handleMenuNav(
  channel: BotChannel,
  nodes: BotNode[],
  conversation: { id: string; botWaitingNodeId: string },
  ctx: Parameters<typeof executeFrom>[3]
): Promise<boolean> {
  const text = (ctx.incomingText || "").trim();
  if (text !== NAV_BACK && text !== NAV_MAIN) return false;
  const trail = await getMenuTrail(conversation.id);
  if (!trail.length) return false;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const current = byId.get(trail[trail.length - 1]);
  if (!current || current.content.kind !== "list" || !current.content.navOptions) return false;

  let target = trail[0];
  let rest: string[] = [];
  if (text === NAV_BACK) {
    // Waiting at that very menu: back means the one before it. After an answer: back re-shows that menu.
    const before = conversation.botWaitingNodeId === current.id ? trail.slice(0, -1) : trail;
    if (before.length) {
      target = before[before.length - 1];
      rest = before.slice(0, -1);
    }
  }
  if (!byId.has(target)) return false;
  await setMenuTrail(conversation.id, rest);
  await prisma.conversation.update({ where: { id: conversation.id }, data: { botWaitingNodeId: "" } });
  await executeFrom(channel, nodes, target, ctx);
  return true;
}

/** Marker for a catalog opened by a catalog template's button (no bot flow involved). */
export const CATALOG_TEMPLATE_WAITING = "__catalog_template__";

/** The customer tapped a catalog template's button: show the catalog and keep answering its cards. */
export async function startTemplateCatalog(channel: BotChannel, input: { tenantId: string; conversationId: string; recipientId: string }) {
  const shown = await openCatalog(catalogContext(channel, input), "");
  if (shown) await prisma.conversation.update({ where: { id: input.conversationId }, data: { botWaitingNodeId: CATALOG_TEMPLATE_WAITING } });
  return shown;
}

/** True when the customer already wrote in this conversation before the message being handled now. */
async function isReturningCustomer(conversationId: string): Promise<boolean> {
  const inbound = await prisma.message.count({ where: { conversationId, direction: "in" } });
  return inbound > 1;
}

export async function runChannelBot(
  channel: BotChannel,
  input: { tenantId: string; conversationId: string; recipientId: string; incomingText?: string; replyId?: string; location?: Coordinates }
) {
  const tenantId = input.tenantId || "tenant-demo";

  // "أنا وصلت" from a curbside customer: alert the team, with or without a bot flow.
  if (isArrivalMessage(input.replyId, input.incomingText)) {
    const answer = await recordArrival(tenantId, input.conversationId);
    if (answer) {
      await sendBotText(channel, { tenantId, conversationId: input.conversationId, recipientId: input.recipientId, text: answer });
      return;
    }
  }

  // A clinic: the buttons of an appointment reminder, and a booking chat opened from them, work with or without a bot flow.
  const clinicChat = await prisma.conversation.findFirst({ where: { id: input.conversationId, tenantId }, select: { botWaitingNodeId: true, customer: { select: { name: true, phone: true } } } });
  const standalone = clinicChat?.botWaitingNodeId === CLINIC_WAITING;
  if (clinicChat && (standalone || isClinicAction({ id: input.replyId, text: input.incomingText }))) {
    const { isClinic } = await import("./clinic");
    if (await isClinic(tenantId)) {
      const base = { tenantId, conversationId: input.conversationId, recipientId: input.recipientId, customerName: clinicChat.customer.name, customerPhone: clinicChat.customer.phone };
      const clinic = clinicContext(channel, base);
      const startedAt = await clinicSessionStartedAt(clinic);
      // A team member stepped into the booking chat: typed words are theirs to answer (a tapped button still works).
      if (standalone && !input.replyId && startedAt && (await humanHasJoined(input.conversationId, startedAt))) {
        await endClinicSession(clinic);
        await prisma.conversation.updateMany({ where: { id: input.conversationId, botWaitingNodeId: CLINIC_WAITING }, data: { botWaitingNodeId: "" } });
        return;
      }
      // A tap that belongs to the booking step of a flow is left to that step below.
      const inFlowStep = !standalone && Boolean(clinicChat.botWaitingNodeId) && (await getBotNodes(tenantId, channel)).some((node) => node.id === clinicChat.botWaitingNodeId && node.content.kind === "booking");
      if (!inFlowStep || /^cl_(conf|re|cx|cxy|keep):/.test(input.replyId ?? "")) {
        const outcome = await handleClinicReply(clinic, { id: input.replyId, text: input.incomingText || "" });
        if (outcome !== "ignored") {
          await prisma.conversation.updateMany({ where: { id: input.conversationId }, data: { botWaitingNodeId: outcome === "handled" ? CLINIC_WAITING : "" } });
          if (outcome === "agent") await handClinicChatToTeam(channel, base);
          return;
        }
        if (standalone) await prisma.conversation.updateMany({ where: { id: input.conversationId, botWaitingNodeId: CLINIC_WAITING }, data: { botWaitingNodeId: "" } });
      }
    }
  }

  // A lead a CRM assigned to an employee: the AI keeps the chat going as that employee until a person steps in.
  if (channel === "whatsapp" && input.incomingText && !input.replyId) {
    const { handleCrmAiReply, startInquiryAi } = await import("./crm-ai");
    // First contact from a customer asking in general: the AI takes the chat when the owner turned that on.
    await startInquiryAi(tenantId, input.conversationId);
    if (await handleCrmAiReply({ tenantId, conversationId: input.conversationId, phone: input.recipientId })) return;
  }

  // "تتبع طلبي": the customer's own orders (this conversation only), answered at any point of the chat.
  if (!input.replyId && input.incomingText) {
    const { parseTrackRequest, buildCustomerTrackingReply, isOwnPhoneMessage } = await import("./order-tracking");
    const track = parseTrackRequest(input.incomingText);
    const ownPhone = !track.match && (await isOwnPhoneMessage(input.conversationId, input.incomingText));
    if (track.match || ownPhone) {
      const reply = await buildCustomerTrackingReply(tenantId, input.conversationId, track.number);
      if (reply) {
        await sendBotText(channel, { tenantId, conversationId: input.conversationId, recipientId: input.recipientId, text: reply });
        return;
      }
    }
  }

  // A catalog opened from a catalog template works even when no bot flow is set up.
  const catalogSession = await prisma.conversation.findFirst({ where: { id: input.conversationId, botWaitingNodeId: CATALOG_TEMPLATE_WAITING }, select: { id: true } });
  if (catalogSession) {
    const outcome = await handleCatalogReply(catalogContext(channel, { tenantId, conversationId: input.conversationId, recipientId: input.recipientId }), { id: input.replyId, text: input.incomingText || "" }, "");
    if (outcome === "agent") {
      const claimed = await prisma.conversation.updateMany({ where: { id: input.conversationId, botWaitingNodeId: CATALOG_TEMPLATE_WAITING }, data: { botWaitingNodeId: "" } });
      if (claimed.count === 0) return;
      await prisma.conversation.updateMany({ where: { id: input.conversationId, status: "closed" }, data: { status: "unassigned", assignee: "بدون موظف" } });
      await sendBotText(channel, { tenantId, conversationId: input.conversationId, recipientId: input.recipientId, text: "تم تحويلك لأحد موظفينا، سيتواصل معك قريبًا." });
    }
    return;
  }

  const settings = await getBotSettings(tenantId, channel);
  if (!settings.enabled) return;

  const conversation = await prisma.conversation.findUnique({ where: { id: input.conversationId }, include: { customer: true } });
  if (!conversation) return;

  const nodes = await getBotNodes(tenantId, channel);
  if (!nodes.length) return;

  // Outside work hours the customer is told so first (once a day), then the flow carries on: the menu and the team hand-off still run.
  await checkOffHoursAutoReply(input.conversationId, tenantId, { fromBot: true });

  const ctx = {
    tenantId,
    conversationId: input.conversationId,
    recipientId: input.recipientId,
    incomingText: input.incomingText,
    replyId: input.replyId,
    location: input.location,
    customerName: conversation.customer.name,
    customerPhone: conversation.customer.phone
  };

  if (!conversation.botRanAt) {
    // Claim the "start the flow" step atomically: only the invocation whose
    // UPDATE actually flips botRanAt from empty gets to run executeFrom.
    // Two webhook deliveries landing close enough together that both read
    // botRanAt as empty before either write commits would otherwise both
    // send the welcome step.
    const claimed = await prisma.conversation.updateMany({
      where: { id: input.conversationId, botRanAt: "" },
      data: { botRanAt: new Date().toISOString() }
    });
    if (claimed.count === 0) return;
    await setMenuTrail(input.conversationId, []);
    // A customer who wrote before and is back (the conversation was closed and they messaged again): greet them first.
    if (await isReturningCustomer(input.conversationId)) {
      const name = friendlyCustomerName(conversation.customer.name, conversation.customer.phone);
      await sendBotText(channel, { ...ctx, text: name === "عميلنا" ? "أهلًا بعودتك 👋" : `أهلًا بعودتك يا ${name} 👋` });
    }
    await executeFrom(channel, nodes, nodes[0].id, ctx);
    return;
  }

  if (conversation.botRanAt && (await handleMenuNav(channel, nodes, { id: conversation.id, botWaitingNodeId: conversation.botWaitingNodeId }, ctx))) return;

  if (conversation.botWaitingNodeId) {
    const waitingId = conversation.botWaitingNodeId;
    const waitingNode = nodes.find((node) => node.id === waitingId);
    if (!waitingNode) {
      await prisma.conversation.updateMany({ where: { id: input.conversationId, botWaitingNodeId: waitingId }, data: { botWaitingNodeId: "" } });
      return;
    }

    if (waitingNode.content.kind === "aiReply") {
      // A team member answered: the AI stops, so the customer never gets both a person and the assistant.
      if (await humanHasJoined(input.conversationId)) {
        await prisma.conversation.updateMany({ where: { id: input.conversationId, botWaitingNodeId: waitingId }, data: { botWaitingNodeId: "" } });
        return;
      }
      const claimed = await prisma.conversation.updateMany({
        where: { id: input.conversationId, botWaitingNodeId: waitingId },
        data: { botWaitingNodeId: "" }
      });
      if (claimed.count === 0) return;
      await executeFrom(channel, nodes, waitingId, ctx);
      return;
    }

    if (waitingNode.content.kind === "branch") {
      const claimed = await prisma.conversation.updateMany({
        where: { id: input.conversationId, botWaitingNodeId: waitingId },
        data: { botWaitingNodeId: "" }
      });
      if (claimed.count === 0) return;
      await handleBranchReply(branchContext(channel, ctx), input.location);
      if (waitingNode.content.next) await executeFrom(channel, nodes, waitingNode.content.next, ctx);
      return;
    }

    if (waitingNode.content.kind === "booking") {
      const clinic = clinicContext(channel, ctx);
      const startedAt = await clinicSessionStartedAt(clinic);
      if (!input.replyId && startedAt && (await humanHasJoined(input.conversationId, startedAt))) {
        await endClinicSession(clinic);
        await prisma.conversation.updateMany({ where: { id: input.conversationId, botWaitingNodeId: waitingId }, data: { botWaitingNodeId: "" } });
        return;
      }
      const outcome = await handleClinicReply(clinic, { id: input.replyId, text: input.incomingText || "" });
      if (outcome === "handled") return;
      // The session expired and the customer typed: start the questions again.
      if (outcome === "ignored") {
        if (!(input.incomingText || "").trim()) return;
        if (await startClinicBooking(clinic, waitingNode.content.text)) return;
      }
      const claimed = await prisma.conversation.updateMany({ where: { id: input.conversationId, botWaitingNodeId: waitingId }, data: { botWaitingNodeId: "" } });
      if (claimed.count === 0) return;
      if (outcome === "agent") {
        await handClinicChatToTeam(channel, ctx);
        return;
      }
      if (waitingNode.content.next) await executeFrom(channel, nodes, waitingNode.content.next, ctx);
      return;
    }

    if (waitingNode.content.kind === "catalog") {
      const outcome = await handleCatalogReply(catalogContext(channel, ctx), { id: input.replyId, text: input.incomingText || "", location: input.location }, waitingNode.content.text);
      if (outcome !== "agent") return;

      const claimedHandoff = await prisma.conversation.updateMany({
        where: { id: input.conversationId, botWaitingNodeId: waitingId },
        data: { botWaitingNodeId: "" }
      });
      if (claimedHandoff.count === 0) return;
      if (waitingNode.content.next) {
        await executeFrom(channel, nodes, waitingNode.content.next, ctx);
        return;
      }
      await prisma.conversation.updateMany({ where: { id: input.conversationId, status: "closed" }, data: { status: "unassigned", assignee: "بدون موظف" } });
      await sendBotText(channel, { ...ctx, text: "تم تحويلك لأحد موظفينا، سيتواصل معك قريبًا." });
      return;
    }

    const targetId = matchListReply(waitingNode, input.incomingText || "");
    if (!targetId) {
      // The customer typed something instead of choosing: show the menu again until they pick from it.
      if (waitingNode.content.kind !== "list" || input.replyId) return;
      if (!(input.incomingText || "").trim()) return;
      if (await humanHasJoined(input.conversationId)) return;
      const reshow = await prisma.conversation.updateMany({ where: { id: input.conversationId, botWaitingNodeId: waitingId }, data: { botWaitingNodeId: "" } });
      if (reshow.count === 0) return;
      await executeFrom(channel, nodes, waitingId, ctx);
      return;
    }

    // Same atomicity concern as above: only advance past this waiting step
    // once, even if the customer's reply is delivered to the webhook twice.
    const claimed = await prisma.conversation.updateMany({
      where: { id: input.conversationId, botWaitingNodeId: waitingId },
      data: { botWaitingNodeId: "" }
    });
    if (claimed.count === 0) return;
    await executeFrom(channel, nodes, targetId, ctx);
  }
}

export async function runWhatsAppBot(input: { tenantId: string; conversationId: string; phone: string; incomingText?: string; replyId?: string; location?: Coordinates }) {
  return runChannelBot("whatsapp", { tenantId: input.tenantId, conversationId: input.conversationId, recipientId: input.phone, incomingText: input.incomingText, replyId: input.replyId, location: input.location });
}

export async function runTelegramBot(input: { tenantId: string; conversationId: string; chatId: string; incomingText?: string }) {
  return runChannelBot("telegram", { tenantId: input.tenantId, conversationId: input.conversationId, recipientId: input.chatId, incomingText: input.incomingText });
}
