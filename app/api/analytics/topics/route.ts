import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { analyzeConversation, conversationsAwaitingAnalysis, getTopicAnalytics } from "../../../../lib/conversation-analysis";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { getEmployeeForUser, getVisibleAssigneeNames, userHasViewPermission } from "../../../../lib/permissions-server";
import { consumeRateLimit, requestIdentifier } from "../../../../lib/rate-limit";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";
export const maxDuration = 120;

/** Conversations analyzed in one request; the page asks again while the person keeps it running. */
const BATCH = 4;
const periodDays = (value: unknown) => ([7, 30, 90].includes(Number(value)) ? Number(value) : 30);
/** Reasons that would fail every following conversation the same way. */
const STOPS = new Set(["disabled", "usage_limit", "budget_limit", "plan_upgrade_required", "managed_not_ready", "key_unavailable", "provider_unavailable"]);

/** The owner and supervisors only; a supervisor sees their own and their team's conversations. */
async function viewer() {
  const user = await getCurrentUser();
  if (!user) return { error: jsonError("يلزم تسجيل الدخول", 401) };
  if (!(await userHasViewPermission(user, "analytics"))) return { error: jsonError("صفحة التحليلات متاحة لمالك الحساب والمشرف", 403) };
  return { user, assignees: await getVisibleAssigneeNames(user, await getEmployeeForUser(user)) };
}

export async function GET(request: NextRequest) {
  const access = await viewer();
  if (access.error) return access.error;
  return jsonOk(await getTopicAnalytics(access.user.tenantId, periodDays(request.nextUrl.searchParams.get("days")), access.assignees));
}

export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const access = await viewer();
  if (access.error) return access.error;
  const rateLimit = await consumeRateLimit("analytics-analyze", requestIdentifier(request, access.user.id), 20, 60 * 1000);
  if (!rateLimit.allowed) return jsonError("محاولات كثيرة. حاول مرة أخرى بعد قليل", 429);
  const body = (await request.json().catch(() => null)) as { days?: unknown; skip?: unknown } | null;
  // Conversations that already failed in this run are not tried again.
  const skip = new Set(Array.isArray(body?.skip) ? body.skip.filter((id): id is string => typeof id === "string").slice(0, 200) : []);
  const waiting = (await conversationsAwaitingAnalysis(access.user.tenantId, periodDays(body?.days), access.assignees)).filter((id) => !skip.has(id));

  let done = 0;
  const failed: string[] = [];
  let stopped = "";
  for (const id of waiting.slice(0, BATCH)) {
    const result = await analyzeConversation(access.user.tenantId, access.user.id, id);
    if (result.ok) { done += 1; continue; }
    if (STOPS.has(result.reason)) { stopped = result.reason; break; }
    failed.push(id);
  }
  return jsonOk({ done, failed, stopped, remaining: Math.max(0, waiting.length - done - failed.length) });
}
