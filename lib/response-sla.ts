import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { teamLeadNames } from "./team-leads";
import { ensureSchema } from "./database";
import { isWithinWorkHours } from "./work-hours";
import { logEscalationMessage } from "./conversation-system-messages";
import { notifyUsers } from "./push-notifications";
import { getTenantPlanName } from "./plan-access-server";
import { getTenantGrants } from "./plan-grants";
import { isEscalationAllowedForPlan } from "./plan-access";
import { sinceDismissal, stillAwaitsReply } from "./needs-reply";
import { AUTOMATIC_AUTHORS, answeredByAssistant, lastUnansweredMessage } from "./reply-status";
import { conversationsWithActiveAi } from "./crm-ai";
import { aiReplyNodeIds } from "./bot-engine";

const DEFAULT_ESCALATION_MINUTES = 30;
// The coarse, cheap "which tenants have anything overdue at all" filter
// below has to use the shortest possible per-tenant threshold a tenant
// could configure - otherwise a tenant with a shorter-than-default
// escalationMinutes could have overdue conversations that this filter
// silently never surfaces.
export const MIN_ESCALATION_MINUTES = 1;
export const MAX_ESCALATION_MINUTES = 1440;
/** Conversations read with their messages at a time; every candidate is checked. */
const BATCH_SIZE = 200;
/** Older messages never raise a new alert. Long enough to cover a weekend or a holiday outside work hours. */
const LOOKBACK_DAYS = 7;
/**
 * Messages from before this day were mostly never checked (only the oldest 100 open conversations were), so they are
 * left alone: otherwise the first run would raise every one of them at once.
 */
const CHECK_MESSAGES_FROM = "2026-11-30T09:00:00.000Z";

/** The oldest customer message that may still be escalated. */
export function escalationWindowStart(now = Date.now()): string {
  const recent = new Date(now - LOOKBACK_DAYS * 86_400_000).toISOString();
  return recent > CHECK_MESSAGES_FROM ? recent : CHECK_MESSAGES_FROM;
}

/**
 * Finds the team supervisors' UserAccount ids for whoever a conversation is
 * assigned to (Conversation.assignee is a display name, matched against
 * Employee.name within the tenant), and separately the tenant owner's
 * UserAccount id - the "team's supervisor and the admin" this escalates to.
 * Either can come back null (no matching team/lead account, or no owner
 * account yet), which the caller simply skips.
 */
export async function findEscalationTargets(tenantId: string, assignee: string): Promise<string[]> {
  const targets = new Set<string>();

  const owner = await prisma.userAccount.findFirst({ where: { tenantId, role: "مالك الحساب" } });
  if (owner) targets.add(owner.id);

  if (assignee && assignee !== "بدون موظف") {
    const assigneeEmployee = await prisma.employee.findFirst({ where: { tenantId, name: assignee } });
    if (assigneeEmployee) {
      const membership = await prisma.teamMember.findFirst({
        where: { employeeId: assigneeEmployee.id },
        include: { team: true }
      });
      // Every supervisor of the team hears about it.
      for (const name of membership ? teamLeadNames(membership.team) : []) {
        const leadEmployee = await prisma.employee.findFirst({ where: { tenantId, name } });
        if (leadEmployee?.userId) targets.add(leadEmployee.userId);
      }
    }
  }

  return [...targets];
}

async function escalateConversation(conversation: { id: string; tenantId: string; assignee: string; customer: { name: string; phone: string } }, minutes: number) {
  const targetUserIds = await findEscalationTargets(conversation.tenantId, conversation.assignee);

  await notifyUsers(targetUserIds, {
    title: `تصعيد: ${conversation.customer.name}`,
    body: `لم يتم الرد على العميل خلال ${minutes} دقيقة`,
    url: conversation.customer.phone
      ? `/dashboard?view=inbox&phone=${encodeURIComponent(conversation.customer.phone)}&name=${encodeURIComponent(conversation.customer.name)}`
      : "/dashboard?view=inbox"
  }).catch((error) => console.error(`Escalation push notification failed for conversation ${conversation.id}`, error));

  const notifiedNames: string[] = [];
  if (targetUserIds.length) notifiedNames.push("المشرف والإدارة");

  await logEscalationMessage({ conversationId: conversation.id, notifiedNames, minutes });
}

/**
 * The conversations that may be due, by workspace: the customer's last message has no reply from a person after it and
 * was not alerted about or dismissed yet. It may return too many, never too few: escalateTenant applies the exact rules.
 */
async function escalationCandidates(windowStart: string, latest: string): Promise<Map<string, string[]>> {
  const rows = await prisma.$queryRaw<Array<{ id: string; tenant_id: string }>>`
    SELECT c.id, c.tenant_id FROM conversations c
    WHERE c.status <> 'closed' AND c.channel <> 'email' AND EXISTS (
      SELECT 1 FROM messages m
      WHERE m.conversation_id = c.id AND m.direction = 'in' AND m.created_at >= ${windowStart} AND m.created_at <= ${latest}
        AND c.escalated_for_message_id <> m.id AND c.escalated_for_message_id <> ('dismissed:' || m.id)
        AND NOT EXISTS (
          SELECT 1 FROM messages later
          WHERE later.conversation_id = c.id AND later.created_at > m.created_at
            AND (later.direction = 'in' OR (later.direction = 'out' AND later.delivery_status <> 'failed'
              AND TRIM(later.author) NOT IN (${Prisma.join([...AUTOMATIC_AUTHORS])})))
        )
    )
    ORDER BY c.tenant_id, c.id`;
  const byTenant = new Map<string, string[]>();
  for (const row of rows) {
    const ids = byTenant.get(row.tenant_id);
    if (ids) ids.push(row.id);
    else byTenant.set(row.tenant_id, [row.id]);
  }
  return byTenant;
}

/**
 * Escalates every candidate conversation of one workspace whose customer's last message has waited `minutes` with no reply from
 * a person on the team (the bot, automatic notices and failed sends are no reply). One the AI is in charge of is left
 * alone while it answers; once it hands over, ends, or fails to answer, the usual rule applies.
 */
async function escalateTenant(tenantId: string, minutes: number, windowStart: string, ids: string[]): Promise<number> {
  const cutoff = new Date(Date.now() - minutes * 60000).toISOString();
  let escalated = 0;
  const aiThreads = await conversationsWithActiveAi(tenantId);
  const aiSteps = await aiReplyNodeIds(tenantId);

  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const batch = await prisma.conversation.findMany({
      where: {
        tenantId,
        id: { in: ids.slice(start, start + BATCH_SIZE) },
        status: { not: "closed" },
        // Email is not a chat: a message there may legitimately wait for hours, so it never raises an SLA alert.
        channel: { not: "email" },
        messages: { some: { direction: "in", createdAt: { gte: windowStart, lte: cutoff } } }
      },
      orderBy: { id: "asc" },
      include: {
        customer: true,
        // "note" rows (assignment and escalation lines) are neither the customer's messages nor replies.
        messages: {
          where: { direction: { in: ["in", "out"] }, createdAt: { gte: windowStart } },
          orderBy: { createdAt: "asc" },
          select: { id: true, direction: true, text: true, attachmentType: true, author: true, createdAt: true, deliveryStatus: true }
        }
      }
    });

    for (const conversation of batch) {
      // What a person already took off the list by hand does not count again; only what the customer wrote after it.
      const thread = sinceDismissal(conversation.messages, conversation.escalatedForMessageId);
      const last = lastUnansweredMessage(thread);
      // The wait is counted from the customer's last message: a newer one starts it again.
      if (!last || last.createdAt > cutoff) continue;
      if (conversation.escalatedForMessageId === last.id) continue;
      if ((aiThreads.has(conversation.id) || aiSteps.has(conversation.botWaitingNodeId)) && answeredByAssistant(conversation.messages, last)) continue;
      // "ok, thanks" ends a conversation: only what still expects a reply is escalated (lib/needs-reply.ts).
      if (!stillAwaitsReply(thread)) continue;

      try {
        // Claimed first, so two overlapping runs cannot both raise the same alert.
        const claimed = await prisma.conversation.updateMany({
          where: { id: conversation.id, escalatedForMessageId: conversation.escalatedForMessageId },
          data: { escalatedForMessageId: last.id }
        });
        if (!claimed.count) continue;
        await escalateConversation(conversation, minutes);
        escalated += 1;
      } catch (error) {
        console.error(`Escalation failed for conversation ${conversation.id}`, error);
      }
    }
  }
  return escalated;
}

/**
 * Escalates conversations that have gone the tenant's configured number of
 * minutes (TenantPreference.escalationMinutes, default 30 - settable from
 * the Automations view) since the customer's last message without a reply from
 * the team, during the tenant's configured work hours (lib/work-hours.ts) -
 * customer service policy: "لو خدمة العملاء ما ردوا على العميل خلال X دقيقة
 * تصعد المحادثة للمشرف تبع الفريق والإدارة". Runs off the existing campaigns
 * cron tick. A customer who only closed the chat (thanks, "ok" to no
 * question) is not escalated. Dedup is per customer message:
 * escalatedForMessageId only matches the message already alerted about, so a
 * newer unanswered one escalates again once it has waited in turn.
 */
export async function escalateUnansweredConversations() {
  await ensureSchema();

  const windowStart = escalationWindowStart();
  // Overdue under the shortest threshold anyone can set; each workspace's own duration is applied below.
  const latest = new Date(Date.now() - MIN_ESCALATION_MINUTES * 60000).toISOString();

  let escalated = 0;

  for (const [tenantId, ids] of await escalationCandidates(windowStart, latest)) {
    // One workspace's failure never stops the others.
    try {
      // Plans without escalation (e.g. the single-user individuals plan) never raise SLA alerts.
      const grants = await getTenantGrants(tenantId);
      if (!isEscalationAllowedForPlan(await getTenantPlanName(tenantId), grants)) continue;
      const preference = await prisma.tenantPreference.findUnique({ where: { tenantId }, select: { escalationMinutes: true, escalationEnabled: true } });
      // The owner can switch escalation off for the workspace.
      if (preference?.escalationEnabled === 0) continue;
      if (!(await isWithinWorkHours(tenantId))) continue;

      // A duration set by the platform team for this workspace wins; otherwise the owner's own setting, otherwise the default.
      const minutes = grants.numbers.escalationMinutes
        ?? (preference?.escalationMinutes && preference.escalationMinutes >= MIN_ESCALATION_MINUTES && preference.escalationMinutes <= MAX_ESCALATION_MINUTES
          ? preference.escalationMinutes
          : DEFAULT_ESCALATION_MINUTES);

      escalated += await escalateTenant(tenantId, minutes, windowStart, ids);
    } catch (error) {
      console.error(`Escalation failed for workspace ${tenantId}`, error);
    }
  }

  return { escalated };
}
