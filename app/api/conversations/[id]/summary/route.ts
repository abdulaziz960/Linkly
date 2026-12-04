import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { analysisProblem } from "../../../../../lib/analysis-types";
import { analyzeConversation, getConversationSummary } from "../../../../../lib/conversation-analysis";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { canAccessConversation } from "../../../../../lib/permissions-server";
import { consumeRateLimit, requestIdentifier } from "../../../../../lib/rate-limit";
import { actingUserForConversation } from "../../../../../lib/workspaces/acting";
import { jsonError, jsonOk } from "../../../_utils/json";

type RouteContext = { params: Promise<{ id: string }> };

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const sessionUser = await getCurrentUser();
  if (!sessionUser) return jsonError("يلزم تسجيل الدخول", 401);
  const user = await actingUserForConversation(sessionUser, id);
  if (!(await canAccessConversation(user, id))) return jsonError("المحادثة غير موجودة", 404);
  return jsonOk(await getConversationSummary(user.tenantId, id));
}

/** Writes (or refreshes) the AI summary of one conversation. */
export async function POST(request: NextRequest, context: RouteContext) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const { id } = await context.params;
  const sessionUser = await getCurrentUser();
  if (!sessionUser) return jsonError("يلزم تسجيل الدخول", 401);
  const rateLimit = await consumeRateLimit("conversation-summary", requestIdentifier(request, sessionUser.id), 15, 60 * 1000);
  if (!rateLimit.allowed) return jsonError("محاولات كثيرة. حاول مرة أخرى بعد قليل", 429);
  const user = await actingUserForConversation(sessionUser, id);
  if (!(await canAccessConversation(user, id))) return jsonError("المحادثة غير موجودة", 404);
  const result = await analyzeConversation(user.tenantId, user.id, id);
  if (!result.ok) return jsonError(analysisProblem(result.reason).ar, 409);
  return jsonOk({ summary: result.summary });
}
