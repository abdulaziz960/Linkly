import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { prisma } from "../../../../../lib/prisma";
import { runWorkspaceAi } from "../../../../../lib/workspace-ai";
import { findKbContext } from "../../../../../lib/knowledge-base";
import { aiOperations, type AiOperation } from "../../../../../lib/ai-types";
import { getEmployeeForUser } from "../../../../../lib/permissions-server";
import { consumeRateLimit, requestIdentifier } from "../../../../../lib/rate-limit";
import { jsonError, jsonOk } from "../../../_utils/json";
import { isGoogleAiExcludedChannel } from "../../../../../lib/google-ai-channel";

type RouteContext = { params: Promise<{ id: string }> };

export const runtime = "nodejs";

export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);

  // Each call is an LLM request with real cost; without a cap an assigned
  // employee could hammer this in a tight loop (pre-launch audit finding).
  const rateLimit = await consumeRateLimit("suggest-reply", requestIdentifier(request, user.id), 20, 60 * 1000);
  if (!rateLimit.allowed) {
    return jsonError("محاولات كثيرة. حاول مرة أخرى بعد قليل", 429);
  }

  const conversation = await prisma.conversation.findFirst({
    where: { id, tenantId: user.tenantId },
    include: { customer: true }
  });
  if (!conversation) return jsonError("المحادثة غير موجودة", 404);
  if (user.role !== "مالك الحساب") {
    const employee = await getEmployeeForUser(user);
    if (!employee || employee.name !== conversation.assignee) return jsonError("المحادثة غير موجودة", 404);
  }
  if (isGoogleAiExcludedChannel(conversation.channel)) return jsonError("الذكاء الاصطناعي غير متاح لمحادثات Google", 403);

  const body = (await request.json().catch(() => null)) as { language?: "ar" | "en"; operation?: AiOperation; draft?: string } | null;
  if (body?.operation !== undefined && (body.operation === "analyze" || !aiOperations.includes(body.operation))) return jsonError("عملية غير معروفة", 400);
  if (body?.draft !== undefined && (typeof body.draft !== "string" || body.draft.length > 8000)) return jsonError("المسودة طويلة أو غير صالحة", 400);
  if (["rewrite", "correct", "translate"].includes(body?.operation || "") && !body?.draft?.trim()) return jsonError("اكتب مسودة أولاً", 400);

  const messages = await prisma.message.findMany({
    where: { conversationId: id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { direction: true, text: true },
    take: 50
  });

  // Ground suggested replies in the tenant's own knowledge base. `messages`
  // is newest-first here, so the first inbound ones are the latest questions.
  const operation = body?.operation || "reply";
  const knowledge = operation === "reply" || operation === "next_step"
    ? await findKbContext(user.tenantId, messages.filter((message) => message.direction === "in").slice(0, 2).map((message) => message.text).join("\n"))
    : [];

  const result = await runWorkspaceAi(user.tenantId, user.id, conversation.id, {
    source: "copilot",
    messages: messages.reverse().map((message) => ({ direction: message.direction as "in" | "out" | "note", text: message.text })),
    customerName: conversation.customer.name,
    language: body?.language === "en" ? "en" : "ar",
    operation, draft: body?.draft, knowledge
  });

  return jsonOk(result);
}
