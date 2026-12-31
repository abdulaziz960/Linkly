import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { RECENT_MESSAGES, type MessageActivity } from "../../../../lib/conversation-window";
import { getEmployeeForUser, getVisibleAssigneeNames } from "../../../../lib/permissions-server";
import { prisma } from "../../../../lib/prisma";
import { getWorkspaceViewer, resolveScope } from "../../../../lib/workspaces/service";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

/**
 * Who wrote and when, for every message since `since` in the conversations the user sees: the reports count a whole period,
 * while the inbox carries only the latest messages. A conversation the inbox already covers for that period is left out.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return jsonError("غير مصرح", 401);
  const since = new Date(request.nextUrl.searchParams.get("since") ?? "");
  if (Number.isNaN(since.getTime())) return jsonError("تاريخ البداية غير صحيح");

  // The same conversations as the inbox: this project's, or every project the user belongs to when they look at all of them.
  const viewer = await getWorkspaceViewer();
  const scopes = viewer && (await resolveScope(viewer)) === "all"
    ? await Promise.all(viewer.memberships.map(async ({ project, employee }) => ({
        tenantId: project.tenantId,
        assignees: await getVisibleAssigneeNames({ role: employee.role, email: viewer.user.email, tenantId: project.tenantId }, employee)
      })))
    : [{ tenantId: user.tenantId, assignees: await getVisibleAssigneeNames(user, await getEmployeeForUser(user)) }];

  const activity: MessageActivity = {};
  for (const { tenantId, assignees } of scopes) {
    const rows = await prisma.message.findMany({
      where: { createdAt: { gte: since.toISOString() }, conversation: { tenantId, ...(assignees ? { assignee: { in: assignees } } : {}) } },
      select: { conversationId: true, direction: true, createdAt: true },
      orderBy: { createdAt: "asc" }
    });
    for (const row of rows) (activity[row.conversationId] ??= []).push([row.direction as "in" | "out" | "note", row.createdAt]);
  }
  for (const [id, messages] of Object.entries(activity)) if (messages.length < RECENT_MESSAGES) delete activity[id];
  return jsonOk(activity);
}
