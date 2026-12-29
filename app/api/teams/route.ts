import { assertWithinPlanLimit, PlanLimitError } from "../../../lib/plan-access-server";
import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { getTeams } from "../../../lib/database";
import { getCurrentUser } from "../../../lib/auth";
import { userHasViewPermission } from "../../../lib/permissions-server";
import { prisma } from "../../../lib/prisma";
import { leadColumns } from "../../../lib/team-leads";
import { jsonError, jsonOk } from "../_utils/json";
import { logAdminAction, getTenantCompanyName } from "../../../lib/subscriptions";

export const runtime = "nodejs";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (!(await userHasViewPermission(user, "teams"))) return jsonError("لا تملك صلاحية الوصول لهذه الميزة", 403);

  return jsonOk(await getTeams(user.tenantId));
}

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (!(await userHasViewPermission(user, "teams"))) return jsonError("لا تملك صلاحية الوصول لهذه الميزة", 403);

  const body = (await request.json()) as {
    name?: string;
    lead?: string;
    leads?: string[];
    routing?: string;
    memberIds?: string[];
  };
  const name = body.name?.trim();
  const memberIds = (body.memberIds || []).filter((memberId) => memberId?.trim());

  if (!name) return jsonError("اسم الفريق مطلوب");
  try {
    await assertWithinPlanLimit(user.tenantId, "teams");
  } catch (error) {
    if (error instanceof PlanLimitError) return jsonError(error.message, 403);
    throw error;
  }
  if (!memberIds.length) return jsonError("اختر عضوًا واحدًا على الأقل قبل إنشاء الفريق");

  const team = await prisma.team.create({
    data: {
      id: `team-${randomUUID()}`,
      tenantId: user.tenantId,
      name,
      ...leadColumns(body),
      routing: body.routing || "يدوي",
      members: {
        create: memberIds.map((employeeId) => ({ employeeId }))
      }
    },
    include: { members: true }
  });

  await logAdminAction(
    user.tenantId,
    await getTenantCompanyName(user.tenantId),
    `تم إنشاء فريق "${name}" بواسطة ${user.name}.`,
    "معلومة",
    "الفرق"
  );

  return jsonOk(team);
}
