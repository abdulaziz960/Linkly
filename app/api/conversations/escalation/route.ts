import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { dismissEscalation } from "../../../../lib/conversation-escalation";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { getEmployeeForUser, getVisibleAssigneeNames } from "../../../../lib/permissions-server";
import { actingUserForConversation } from "../../../../lib/workspaces/acting";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_IDS = 500;

/** The owner or a supervisor takes conversations off the escalated list without replying to them. */
export async function DELETE(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const sessionUser = await getCurrentUser();
  if (!sessionUser) return jsonError("يلزم تسجيل الدخول", 401);
  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === "string" && Boolean(id)))].slice(0, MAX_IDS) : [];
  if (!ids.length) return jsonError("لم تُحدد محادثة", 400);

  let removed = 0;
  let allowed = false;
  for (const id of ids) {
    // A conversation handed over from another project of the same account is worked in its own workspace.
    const user = await actingUserForConversation(sessionUser, id);
    if (user.role !== "مالك الحساب" && user.role !== "مشرف") continue;
    allowed = true;
    // A supervisor reaches their own conversations and their team's, like the inbox itself.
    const assignees = await getVisibleAssigneeNames(user, await getEmployeeForUser(user));
    if (await dismissEscalation({ tenantId: user.tenantId, conversationId: id, by: user.name || "المشرف", assignees })) removed += 1;
  }
  if (!allowed) return jsonError("إزالة التصعيد متاحة لمالك الحساب أو المشرف", 403);
  return jsonOk({ removed });
}
