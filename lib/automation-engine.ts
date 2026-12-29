import { prisma } from "./prisma";
import { teamLeadNames } from "./team-leads";
import { assignConversationToProjectEmployee, isProjectEmployeeTarget, PROJECT_EMPLOYEE_PREFIX } from "./workspaces/assign";
import { ensureSchema, getIntegrationSettings } from "./database";
import { formatMessageTime } from "./time";
import { sendWhatsAppTemplateMessage, sendWhatsAppTextMessage, sendWhatsAppUploadedMedia } from "./whatsapp-send";
import { AUTOMATION_MEDIA_ACTIONS, loadAutomationMedia } from "./automation-media";
import { sendTelegramTextMessage } from "./telegram-send";
import { sendInstagramTextMessage } from "./instagram-send";
import { sendFacebookTextMessage } from "./facebook-send";
import { sendXTextMessage } from "./x-send";
import { sendWebsiteTextMessage } from "./website-send";
import { sendEmailMessage } from "./email-channel";
import { sendSms, smsCredentials } from "./sms-send";
import { checkOffHoursAutoReply } from "./work-hours";
import { logAssignmentMessage } from "./conversation-system-messages";
import { triggerWebhookEvent } from "./webhooks";
import { notifyTenant } from "./push-notifications";

export type AutomationTrigger =
  | "تم إنشاء رسالة"
  | "تم فتح محادثة"
  | "رد العميل"
  | "تم إغلاق الرسالة";

type RunContext = {
  conversationId: string;
  tenantId: string;
  messageText?: string;
};

type StoredCondition = { field: string; operator: string; value: string };
type StoredAction = { type: string; target: string; caption?: string; mediaName?: string };

const AUTOMATION_AUTHOR = "الأتمتة";

const statusLabelToValue: Record<string, string | null> = {
  "غير مسندة": "unassigned",
  "مسندة": "assigned",
  "مغلقة": "closed",
  "مفتوحة": null // "open" means anything but closed; handled specially below
};

function parseJsonArray<T>(value: string): T[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function isUnsetPlaceholder(value: string) {
  return !value || value.startsWith("اختر ") || value === "لا يحتاج اختيار";
}

async function loadConversationContext(conversationId: string, tenantId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, tenantId },
    include: { customer: true, tags: true }
  });
  return conversation;
}

function evaluateCondition(
  condition: StoredCondition,
  ctx: { messageText: string; status: string; tagNames: string[]; channel: string; messageAuthor: string }
): boolean {
  if (isUnsetPlaceholder(condition.value)) return true;

  if (condition.field === "الرسالة تحتوي على") {
    const haystack = ctx.messageText.trim();
    const needle = condition.value.trim();
    if (condition.operator === "يحتوي") return haystack.includes(needle);
    if (condition.operator === "لا يساوي") return haystack !== needle;
    return haystack === needle;
  }

  if (condition.field === "العميل لديه وسم") {
    const hasTag = ctx.tagNames.includes(condition.value);
    return condition.operator === "لا يساوي" ? !hasTag : hasTag;
  }

  if (condition.field === "حالة المحادثة") {
    const mapped = statusLabelToValue[condition.value];
    const matches = mapped === null ? ctx.status !== "closed" : ctx.status === mapped;
    return condition.operator === "لا يساوي" ? !matches : matches;
  }

  if (condition.field === "مصدر الرسالة") {
    let matches: boolean;
    if (condition.value === "رد آلي") matches = ctx.messageAuthor === "الرد الآلي";
    else if (condition.value === "WhatsApp") matches = ctx.channel === "whatsapp";
    else matches = ctx.messageAuthor === "" && ctx.channel !== "";
    return condition.operator === "لا يساوي" ? !matches : matches;
  }

  return true;
}

/**
 * "تلقائي بالتساوي" means assignments should spread across the team, so we
 * pick whichever member currently has the fewest open conversations rather
 * than always handing everything to the team lead.
 *
 * Both routing modes additionally prefer a member whose status is "متصل"
 * (online) over one who's "مشغول"/"غير متصل" (busy/offline) - a new
 * conversation shouldn't land on someone who's stepped away while a
 * teammate is actually online. Falls back to every member (including an
 * offline lead) when nobody on the team is online, so a conversation is
 * never left unassigned just because the whole team is away.
 */
export async function pickTeamAssignee(
  team: { lead: string; coLeads?: string; routing: string; members: Array<{ employee: { name: string; status: string } }> } | null,
  tenantId: string
): Promise<string> {
  if (!team) return "";

  const allMembers = team.members.filter((member) => member.employee.name);
  const onlineMembers = allMembers.filter((member) => member.employee.status === "متصل");
  const eligibleMembers = onlineMembers.length ? onlineMembers : allMembers;
  const memberNames = Array.from(new Set(eligibleMembers.map((member) => member.employee.name)));

  if (team.routing !== "تلقائي بالتساوي" || !memberNames.length) {
    const leads = teamLeadNames(team);
    const lead = leads[0] ?? "";
    if (!lead || !onlineMembers.length) return lead;
    // The first supervisor who is online. When they are all busy/offline but a
    // teammate is online, route to that teammate instead of queuing on someone away.
    return leads.find((name) => onlineMembers.some((member) => member.employee.name === name)) ?? (memberNames[0] || lead);
  }

  const counts = await prisma.conversation.groupBy({
    by: ["assignee"],
    where: { tenantId, assignee: { in: memberNames }, status: { not: "closed" } },
    _count: { assignee: true }
  });
  const countByName = new Map(memberNames.map((name) => [name, 0]));
  for (const row of counts) countByName.set(row.assignee, row._count.assignee);

  let picked = memberNames[0];
  let lowest = Infinity;
  for (const name of memberNames) {
    const count = countByName.get(name) ?? 0;
    if (count < lowest) {
      lowest = count;
      picked = name;
    }
  }

  return picked;
}

async function sendChannelText(channel: string, args: { tenantId: string; conversationId: string; recipientId: string; text: string }) {
  const base = { tenantId: args.tenantId, conversationId: args.conversationId, text: args.text, author: AUTOMATION_AUTHOR };

  if (channel === "whatsapp") return sendWhatsAppTextMessage({ ...base, to: args.recipientId });
  if (channel === "telegram") return sendTelegramTextMessage({ ...base, chatId: args.recipientId });
  if (channel === "instagram") return sendInstagramTextMessage({ ...base, recipientId: args.recipientId });
  if (channel === "facebook") return sendFacebookTextMessage({ ...base, recipientId: args.recipientId });
  if (channel === "x") return sendXTextMessage({ ...base, recipientId: args.recipientId });
  if (channel === "website") return sendWebsiteTextMessage({ conversationId: args.conversationId, text: args.text, author: AUTOMATION_AUTHOR });

  if (channel === "email") {
    try {
      await sendEmailMessage(args.recipientId, args.text, "رسالة أتمتة من Linkly", args.tenantId);
    } catch (error) {
      console.error("Automation email send failed", error);
      return { ok: false, error: error instanceof Error ? error.message : "EMAIL_SEND_FAILED" };
    }
    await prisma.message.create({
      data: {
        id: `auto-out-${Date.now()}`,
        conversationId: args.conversationId,
        direction: "out",
        text: args.text,
        time: formatMessageTime(),
        createdAt: new Date().toISOString(),
        author: AUTOMATION_AUTHOR
      }
    });
    return { ok: true };
  }

  if (channel === "sms") {
    const settings = await getIntegrationSettings("sms", args.tenantId);
    const credentials = smsCredentials(settings);
    if (!credentials || !args.recipientId) return { ok: false, skipped: true };
    try {
      await sendSms({ ...credentials, to: args.recipientId, text: args.text });
    } catch (error) {
      console.error("Automation SMS send failed", error);
      return { ok: false, error: error instanceof Error ? error.message : "SMS_SEND_FAILED" };
    }
    await prisma.message.create({
      data: {
        id: `auto-out-${Date.now()}`,
        conversationId: args.conversationId,
        direction: "out",
        text: args.text,
        time: formatMessageTime(),
        createdAt: new Date().toISOString(),
        author: AUTOMATION_AUTHOR
      }
    });
    return { ok: true };
  }

  // Google Maps replies and TikTok messaging need review/thread context this
  // generic action doesn't have, so there's nothing safe to send there.
  return { ok: false, skipped: true };
}

async function executeAction(action: StoredAction, tenantId: string, conversationId: string) {
  if (action.type === "فتح المحادثة") {
    await prisma.conversation.update({ where: { id: conversationId }, data: { status: "unassigned" } });
    return;
  }

  if (action.type === "إضافة وسم") {
    if (isUnsetPlaceholder(action.target)) return;
    await prisma.conversationTag.upsert({
      where: { conversationId_tagName: { conversationId, tagName: action.target } },
      update: {},
      create: { conversationId, tagName: action.target }
    });
    return;
  }

  if (action.type === "إسناد إلى موظف") {
    if (isUnsetPlaceholder(action.target)) return;
    // "ws:<employee id>": an employee of another project of the same account (multi-project accounts only).
    if (isProjectEmployeeTarget(action.target)) {
      await assignConversationToProjectEmployee({ tenantId, conversationId, employeeId: action.target.slice(PROJECT_EMPLOYEE_PREFIX.length), assignedBy: "" }).catch((error) => console.error("Automation: handing over to another project failed", error));
      return;
    }
    await prisma.conversation.update({ where: { id: conversationId }, data: { assignee: action.target, status: "assigned" } });
    await logAssignmentMessage({ conversationId, tenantId, assignee: action.target, assignedBy: "" });
    return;
  }

  if (action.type === "إسناد إلى فريق") {
    if (isUnsetPlaceholder(action.target)) return;
    const team = await prisma.team.findFirst({
      where: { name: action.target, tenantId },
      include: { members: { include: { employee: true } } }
    });
    const assignee = await pickTeamAssignee(team, tenantId);
    await prisma.conversation.update({
      where: { id: conversationId },
      data: { assignee: assignee || action.target, status: "assigned" }
    });
    await logAssignmentMessage({ conversationId, tenantId, assignee: assignee || action.target, assignedBy: "" });
    return;
  }

  if (action.type === "إغلاق المحادثة") {
    await prisma.conversation.update({ where: { id: conversationId }, data: { status: "closed" } });
    return;
  }

  if (AUTOMATION_MEDIA_ACTIONS[action.type]) {
    if (isUnsetPlaceholder(action.target)) return;
    const media = await loadAutomationMedia(tenantId, action.target);
    if (!media || media.kind !== AUTOMATION_MEDIA_ACTIONS[action.type]) return;

    const conversation = await loadConversationContext(conversationId, tenantId);
    // Pictures and videos go out on WhatsApp only; other channels have no safe equivalent here.
    if (!conversation || conversation.channel !== "whatsapp") return;

    const result = await sendWhatsAppUploadedMedia({
      tenantId,
      conversationId,
      to: conversation.customer.phone,
      kind: media.kind,
      dataUrl: media.dataUrl,
      mimeType: media.mimeType,
      fileName: media.name,
      caption: (action.caption || "").replace(/\{\{\s*name\s*\}\}/gi, conversation.customer.name),
      author: AUTOMATION_AUTHOR
    });
    if (!result.ok && !("skipped" in result && result.skipped)) {
      console.error(`Automation media send failed for ${conversationId}`, "error" in result ? result.error : "");
    }
    return;
  }

  if (action.type === "إرسال قالب") {
    if (isUnsetPlaceholder(action.target)) return;
    const template = await prisma.template.findFirst({ where: { name: action.target, tenantId } });
    if (!template) return;

    const conversation = await loadConversationContext(conversationId, tenantId);
    if (!conversation) return;

    if (conversation.channel === "whatsapp") {
      await sendWhatsAppTemplateMessage({
        tenantId,
        conversationId,
        to: conversation.customer.phone,
        templateName: template.name,
        language: template.language,
        templateText: template.message,
        customerName: conversation.customer.name,
        author: AUTOMATION_AUTHOR,
        keepWindowExpired: Boolean(conversation.windowExpired),
        templateId: template.mediaToken || template.id,
        headerType: template.headerType,
        headerText: template.headerText,
        headerMediaDataUrl: template.headerMediaDataUrl
      });
      return;
    }

    const text = template.message.replace(/\{\{\s*name\s*\}\}/gi, conversation.customer.name);
    await sendChannelText(conversation.channel, { tenantId, conversationId, recipientId: conversation.customer.phone, text });
  }
}

async function executeRule(rule: { id: string; actionsJson: string }, tenantId: string, conversationId: string) {
  // Guards every caller (manual run, trigger match, queued run) against ever
  // acting on a conversation outside the rule's own tenant, even if
  // conversationId originated from a client-supplied value.
  const conversation = await loadConversationContext(conversationId, tenantId);
  if (!conversation) return;

  const actions = parseJsonArray<StoredAction>(rule.actionsJson);
  for (const action of actions) {
    try {
      await executeAction(action, tenantId, conversationId);
    } catch (error) {
      console.error(`Automation rule ${rule.id} action ${action.type} failed`, error);
    }
  }
}

/**
 * Runs one specific rule's actions against one conversation right now,
 * skipping its trigger/condition matching entirely - for the Kanban card's
 * "تشغيل أتمتة" quick action, where the agent is explicitly choosing to run
 * it, not waiting for its normal trigger to fire.
 */
export async function runAutomationRuleManually(ruleId: string, tenantId: string, conversationId: string) {
  await ensureSchema();
  const rule = await prisma.automationRule.findFirst({ where: { id: ruleId, tenantId } });
  if (!rule) throw new Error("rule-not-found");
  const conversation = await loadConversationContext(conversationId, tenantId);
  if (!conversation) throw new Error("conversation-not-found");
  await executeRule(rule, tenantId, conversationId);
}

export type SimulationTrigger = "تم إنشاء رسالة" | "تم فتح محادثة" | "رد العميل";

export type SimulationMatch = {
  id: string;
  name: string;
  description: string;
  actions: StoredAction[];
};

/**
 * Preview-only counterpart to runAutomations: reuses the exact same
 * evaluateCondition predicate but never executes an action, queues one, or
 * writes anything - lets a user test a message against their rules to spot
 * conflicting/overlapping matches before turning a rule on for real.
 */
export async function simulateAutomationRules(tenantId: string, input: {
  trigger: SimulationTrigger;
  messageText: string;
  status?: string;
  tagNames?: string[];
  channel?: string;
}): Promise<SimulationMatch[]> {
  const rules = await prisma.automationRule.findMany({
    where: { tenantId, trigger: input.trigger, enabled: 1 }
  });

  const evalCtx = {
    messageText: input.messageText,
    status: input.status ?? "unassigned",
    tagNames: input.tagNames ?? [],
    channel: input.channel ?? "whatsapp",
    messageAuthor: ""
  };

  return rules
    .filter((rule) => parseJsonArray<StoredCondition>(rule.conditionsJson).every((condition) => evaluateCondition(condition, evalCtx)))
    .map((rule) => ({
      id: rule.id,
      name: rule.name,
      description: rule.description,
      actions: parseJsonArray<StoredAction>(rule.actionsJson)
    }));
}

/**
 * Called right after a message is stored (any channel) or a conversation's
 * status changes. Matches enabled rules for this trigger against the
 * conversation's current state, then either runs their actions immediately
 * or queues them for later if the rule has a delay.
 */
export async function runAutomations(trigger: AutomationTrigger, ctx: RunContext) {
  await ensureSchema();

  const conversation = await loadConversationContext(ctx.conversationId, ctx.tenantId);
  if (!conversation) return;
  // A LinkedIn comment is only answered by the Page's team, and never feeds an automated flow (lib/linkedin-data.ts).
  if (conversation.channel === "linkedin") return;

  const rules = await prisma.automationRule.findMany({
    where: { tenantId: ctx.tenantId, trigger, enabled: 1 }
  });
  if (!rules.length) return;

  const lastMessage = ctx.messageText !== undefined
    ? { text: ctx.messageText, author: "" }
    : await prisma.message.findFirst({ where: { conversationId: ctx.conversationId }, orderBy: { createdAt: "desc" } });

  const evalCtx = {
    messageText: ctx.messageText ?? lastMessage?.text ?? "",
    status: conversation.status,
    tagNames: conversation.tags.map((tag) => tag.tagName),
    channel: conversation.channel,
    messageAuthor: (lastMessage && "author" in lastMessage ? lastMessage.author : "") || ""
  };

  for (const rule of rules) {
    const conditions = parseJsonArray<StoredCondition>(rule.conditionsJson);
    const matches = conditions.every((condition) => evaluateCondition(condition, evalCtx));
    if (!matches) continue;

    if (rule.delayMinutes > 0) {
      const runAt = new Date(Date.now() + rule.delayMinutes * 60_000).toISOString();
      await prisma.automationQueueItem.create({
        data: {
          id: `aq-${rule.id}-${Date.now()}`,
          ruleId: rule.id,
          conversationId: ctx.conversationId,
          tenantId: ctx.tenantId,
          runAt,
          createdAt: new Date().toISOString()
        }
      });
    } else {
      await executeRule(rule, ctx.tenantId, ctx.conversationId);
    }
  }
}

/**
 * Convenience wrapper for the inbound side of every channel's inbox module:
 * fires "تم إنشاء رسالة" for every incoming message, plus either
 * "تم فتح محادثة" (first-ever message on this conversation) or "رد العميل"
 * (conversation already had messages) depending on whether this is a brand
 * new conversation.
 */
export async function runInboundMessageAutomations(conversationId: string, tenantId: string, messageText: string) {
  // The push goes out first and in parallel with the rest, and is awaited at the end (so it finishes inside the
  // request): a slow or failing automation, auto-reply or webhook must never delay it or stop it.
  const pushed = notifyIncomingMessage(conversationId, tenantId, messageText);
  try {
    await runAutomations("تم إنشاء رسالة", { conversationId, tenantId, messageText });
    const messageCount = await prisma.message.count({ where: { conversationId } });
    await runAutomations(messageCount <= 1 ? "تم فتح محادثة" : "رد العميل", { conversationId, tenantId, messageText });
  } catch (error) {
    console.error(`Automations failed for conversation ${conversationId}`, error);
  }

  try {
    await checkOffHoursAutoReply(conversationId, tenantId);
    await triggerWebhookEvent(tenantId, "message.received", { conversationId, text: messageText }).catch((error) => {
      console.error(`Webhook delivery failed for conversation ${conversationId}`, error);
    });
  } finally {
    await pushed;
  }
}

/** The customer's name; with the number beside it when the name alone would not tell customers apart ("E", "."). */
function pushTitle(name: string | undefined, phone: string | undefined): string {
  const clean = (name || "").trim();
  if (!clean) return phone || "رسالة جديدة";
  const letters = clean.replace(/[^\p{L}\p{N}]/gu, "");
  return letters.length <= 2 && phone ? `${clean} · ${phone}` : clean;
}

/** The device notification for an incoming message. Never throws. */
async function notifyIncomingMessage(conversationId: string, tenantId: string, messageText: string): Promise<void> {
  try {
    const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { customer: { select: { name: true, phone: true } } } });
    await notifyTenant(tenantId, {
      title: pushTitle(conversation?.customer.name, conversation?.customer.phone),
      body: messageText.trim() || "📎 مرفق جديد",
      // Same deep-link shape DashboardClient.tsx's requestedPhone handler already consumes (see the campaign
      // report's "send message" link) - reuses that existing open-by-phone flow.
      url: conversation?.customer.phone
        ? `/dashboard?view=inbox&phone=${encodeURIComponent(conversation.customer.phone)}&name=${encodeURIComponent(conversation.customer.name)}`
        : "/dashboard?view=inbox",
      tag: `conversation-${conversationId}`
    });
  } catch (error) {
    console.error(`Push notification failed for conversation ${conversationId}`, error);
  }
}

/**
 * Runs queued automation actions whose time has come. Each item is claimed
 * atomically before execution so concurrent cron and dashboard requests do
 * not execute the same action twice.
 */
export async function processDueAutomations(tenantId = "tenant-demo") {
  await ensureSchema();

  const now = new Date().toISOString();
  const due = await prisma.automationQueueItem.findMany({
    where: { tenantId, runAt: { lte: now } },
    take: 20
  });
  if (!due.length) return;

  for (const item of due) {
    const claim = await prisma.automationQueueItem.deleteMany({
      where: { id: item.id, tenantId: item.tenantId, runAt: item.runAt }
    });
    if (claim.count !== 1) continue;
    const rule = await prisma.automationRule.findUnique({ where: { id: item.ruleId } });
    if (rule?.enabled) {
      await executeRule(rule, item.tenantId, item.conversationId);
    }
  }
}
