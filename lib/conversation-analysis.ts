import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { runWorkspaceAi } from "./workspace-ai";
import { getTenantGrants } from "./plan-grants";
import { GOOGLE_AI_EXCLUDED_CHANNELS, isGoogleAiExcludedChannel } from "./google-ai-channel";
import { clipUtf8 } from "./ai-economy";
import { SENTIMENT_LABELS, topicHealth, type ConversationSummary, type Sentiment, type TopicAnalytics, type TopicConversation } from "./analysis-types";

/** Newest messages read for one analysis (the managed assistant reads fewer, see lib/ai-provider.ts). */
const MAX_MESSAGES = 30;
/** Conversations looked at for one analytics page. */
const MAX_CONVERSATIONS = 1000;

const sentimentOf = (label: string): Sentiment => (Object.keys(SENTIMENT_LABELS) as Sentiment[]).find((key) => SENTIMENT_LABELS[key].ar === label) ?? "neutral";

/** Reads the model's answer. Anything that is not the agreed object is rejected rather than shown to a supervisor. */
export function parseAnalysis(raw: string | null | undefined): { summary: string; topic: string; sentiment: Sentiment } | null {
  const text = raw?.trim() || "";
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as { summary?: unknown; topic?: unknown; sentiment?: unknown };
    const summary = typeof value.summary === "string" ? value.summary.trim().slice(0, 700) : "";
    const topic = typeof value.topic === "string" ? value.topic.replace(/\s+/g, " ").trim().slice(0, 40) : "";
    if (!summary || !topic) return null;
    const sentiment = value.sentiment === "positive" || value.sentiment === "negative" ? value.sentiment : "neutral";
    return { summary, topic, sentiment };
  } catch {
    return null;
  }
}

const lastTalkedAt = { where: { direction: { in: ["in", "out"] } }, orderBy: { createdAt: "desc" as const }, take: 1, select: { createdAt: true } };

function toSummary(insight: { summary: string; intent: string; satisfactionLevel: string; createdAt: string }, newestMessageAt: string): ConversationSummary {
  return { summary: insight.summary, topic: insight.intent, sentiment: sentimentOf(insight.satisfactionLevel), createdAt: insight.createdAt, stale: newestMessageAt > insight.createdAt };
}

export async function getConversationSummary(tenantId: string, conversationId: string): Promise<{ summary: ConversationSummary | null; available: boolean }> {
  await ensureSchema();
  const conversation = await prisma.conversation.findFirst({ where: { id: conversationId, tenantId }, select: { channel: true, messages: lastTalkedAt } });
  if (!conversation || isGoogleAiExcludedChannel(conversation.channel)) return { summary: null, available: false };
  const insight = await prisma.conversationInsight.findUnique({ where: { conversationId } });
  const setting = await prisma.aiWorkspaceSetting.findUnique({ where: { tenantId }, select: { enabled: true } });
  return { summary: insight && insight.tenantId === tenantId ? toSummary(insight, conversation.messages[0]?.createdAt || "") : null, available: setting?.enabled === 1 };
}

export type AnalyzeResult = { ok: true; summary: ConversationSummary } | { ok: false; reason: string };

/** Summarizes one conversation and files it under a topic. Each call spends one request of the workspace's AI allowance. */
export async function analyzeConversation(tenantId: string, userId: string, conversationId: string): Promise<AnalyzeResult> {
  await ensureSchema();
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, tenantId },
    select: { channel: true, customer: { select: { name: true } }, messages: { where: { direction: { in: ["in", "out"] } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: MAX_MESSAGES, select: { direction: true, text: true, createdAt: true } } }
  });
  if (!conversation) return { ok: false, reason: "not_found" };
  if (isGoogleAiExcludedChannel(conversation.channel)) return { ok: false, reason: "excluded_channel" };
  if (!conversation.messages.some((message) => message.direction === "in")) return { ok: false, reason: "no_messages" };

  const used = await prisma.conversationInsight.groupBy({ by: ["intent"], where: { tenantId }, _count: { intent: true }, orderBy: { _count: { intent: "desc" } }, take: 30 });
  const business = (await getTenantGrants(tenantId)).activity || "general";
  const topics: string[] = [];
  for (const row of used) {
    if (row.intent && Buffer.byteLength(JSON.stringify([...topics, row.intent]), "utf8") < 1500) topics.push(row.intent);
  }
  const result = await runWorkspaceAi(tenantId, userId, conversationId, {
    source: "copilot", operation: "analyze", language: "ar", customerName: conversation.customer.name,
    messages: [...conversation.messages].reverse().map((message) => ({ direction: message.direction as "in" | "out", text: clipUtf8(message.text, 2000) })),
    draft: JSON.stringify({ business, topics })
  });
  if (!result.suggestion) return { ok: false, reason: result.reason || "provider_unavailable" };
  const parsed = parseAnalysis(result.suggestion);
  if (!parsed) return { ok: false, reason: "unreadable" };

  const createdAt = new Date().toISOString();
  const data = { intent: parsed.topic, satisfactionLevel: SENTIMENT_LABELS[parsed.sentiment].ar, summary: parsed.summary, createdAt };
  await prisma.conversationInsight.upsert({ where: { conversationId }, update: data, create: { id: `cin-${randomUUID()}`, conversationId, tenantId, ...data } });
  return { ok: true, summary: toSummary({ ...data }, conversation.messages[0].createdAt) };
}

async function conversationsInPeriod(tenantId: string, days: number, assignees?: string[]) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = await prisma.conversation.findMany({
    where: {
      tenantId,
      channel: { notIn: [...GOOGLE_AI_EXCLUDED_CHANNELS] },
      messages: { some: { direction: "in", createdAt: { gte: since } } },
      ...(assignees ? { assignee: { in: assignees } } : {})
    },
    orderBy: { lastActivityAt: "desc" },
    take: MAX_CONVERSATIONS,
    select: { id: true, channel: true, assignee: true, customer: { select: { name: true, phone: true } }, messages: lastTalkedAt }
  });
  const insights = await prisma.conversationInsight.findMany({ where: { tenantId, conversationId: { in: rows.map((row) => row.id) } } });
  const byConversation = new Map(insights.map((insight) => [insight.conversationId, insight]));
  return rows.map((row) => {
    const insight = byConversation.get(row.id);
    return { ...row, newestAt: row.messages[0]?.createdAt || "", insight: insight ? toSummary(insight, row.messages[0]?.createdAt || "") : null };
  });
}

/** The conversations of the period that have no summary yet, or got new messages after it: newest first. */
export async function conversationsAwaitingAnalysis(tenantId: string, days: number, assignees?: string[]): Promise<string[]> {
  await ensureSchema();
  return (await conversationsInPeriod(tenantId, days, assignees)).filter((row) => !row.insight || row.insight.stale).map((row) => row.id);
}

/** Topics of the period's analyzed conversations, each judged by how its customers feel. */
export async function getTopicAnalytics(tenantId: string, days: number, assignees?: string[]): Promise<TopicAnalytics> {
  await ensureSchema();
  const rows = await conversationsInPeriod(tenantId, days, assignees);
  const topics = new Map<string, TopicConversation[]>();
  const sentiments: Record<Sentiment, number> = { positive: 0, neutral: 0, negative: 0 };
  let analyzed = 0;
  for (const row of rows) {
    if (!row.insight) continue;
    analyzed += 1;
    sentiments[row.insight.sentiment] += 1;
    const list = topics.get(row.insight.topic) ?? [];
    list.push({ id: row.id, customer: row.customer.name, phone: row.customer.phone, channel: row.channel, assignee: row.assignee, lastMessageAt: row.newestAt, summary: row.insight.summary, sentiment: row.insight.sentiment, stale: row.insight.stale });
    topics.set(row.insight.topic, list);
  }
  const setting = await prisma.aiWorkspaceSetting.findUnique({ where: { tenantId }, select: { enabled: true } });
  return {
    total: rows.length,
    analyzed,
    pending: rows.filter((row) => !row.insight || row.insight.stale).length,
    sentiments,
    available: setting?.enabled === 1,
    topics: [...topics.entries()]
      .map(([name, conversations]) => ({ name, health: topicHealth(conversations.map((item) => item.sentiment)), conversations }))
      .sort((a, b) => b.conversations.length - a.conversations.length || a.name.localeCompare(b.name, "ar"))
  };
}
