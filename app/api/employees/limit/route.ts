import { getCurrentUser } from "../../../../lib/auth";
import { getEmployeeLimitForTenant } from "../../../../lib/employee-limits";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { prisma } from "../../../../lib/prisma";
import { supportWhatsappUrl } from "../../../../lib/support-contact";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

/** Whether this workspace may add another employee, and where to ask for more: only the Linkly team adds users beyond the plan. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("غير مصرح", 401);
  if (!(await userHasViewPermission(user, "employees"))) return jsonError("لا تملك صلاحية الوصول لهذه الميزة", 403);
  const [used, limit] = await Promise.all([
    prisma.employee.count({ where: { tenantId: user.tenantId, status: { not: "مُزال" } } }),
    getEmployeeLimitForTenant(user.tenantId)
  ]);
  return jsonOk({ used, limit, contactUrl: supportWhatsappUrl("السلام عليكم، أبغى أزيد عدد الموظفين في حسابي على لنكلي.") });
}
