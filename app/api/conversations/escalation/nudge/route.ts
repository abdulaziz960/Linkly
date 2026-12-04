import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { NUDGE_COOLDOWN_MINUTES, nudgeAssignee } from "../../../../../lib/conversation-nudge";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { getEmployeeForUser, getVisibleAssigneeNames } from "../../../../../lib/permissions-server";
import { actingUserForConversation } from "../../../../../lib/workspaces/acting";
import { jsonError, jsonOk } from "../../../_utils/json";

export const runtime = "nodejs";

const REASONS = {
  not_found: ["المحادثة غير موجودة", 404],
  not_escalated: ["المحادثة لم تعد مصعّدة", 409],
  unassigned: ["المحادثة غير مسندة لموظف. أسندها أولًا ثم أرسل التنبيه.", 409],
  no_account: ["هذا الموظف ليس له حساب دخول، فلا يمكن تنبيهه.", 409],
  self: ["هذه المحادثة مسندة لك أنت.", 409],
  too_soon: [`أُرسل تنبيه قبل قليل. يمكنك إعادة الإرسال بعد ${NUDGE_COOLDOWN_MINUTES} دقائق.`, 429]
} as const;

/** The owner or a supervisor reminds the assigned employee to answer an escalated conversation. */
export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const sessionUser = await getCurrentUser();
  if (!sessionUser) return jsonError("يلزم تسجيل الدخول", 401);
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return jsonError("لم تُحدد محادثة", 400);

  const user = await actingUserForConversation(sessionUser, id);
  if (user.role !== "مالك الحساب" && user.role !== "مشرف") return jsonError("تنبيه الموظف متاح لمالك الحساب أو المشرف", 403);
  const assignees = await getVisibleAssigneeNames(user, await getEmployeeForUser(user));
  const result = await nudgeAssignee({ tenantId: user.tenantId, conversationId: id, by: { id: user.id, name: user.name, role: user.role }, assignees });
  if (!result.ok) return jsonError(REASONS[result.reason][0], REASONS[result.reason][1]);
  return jsonOk({ employee: result.employee, devices: result.devices });
}
