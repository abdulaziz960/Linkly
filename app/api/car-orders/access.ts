import { getCurrentUser } from "../../../lib/auth";
import { userHasViewPermission } from "../../../lib/permissions-server";
import { getTenantActivity } from "../../../lib/tenant-activity";
import { jsonError } from "../_utils/json";

/** The signed-in person, when their workspace is a car showroom and they may open its requests. */
type Access = { user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>; error?: never } | { error: Response; user?: never };

export async function carShowroomUser(): Promise<Access> {
  const user = await getCurrentUser();
  if (!user) return { error: jsonError("يلزم تسجيل الدخول", 401) };
  if ((await getTenantActivity(user.tenantId)) !== "cars" || !(await userHasViewPermission(user, "pipeline"))) return { error: jsonError("لا تملك صلاحية الوصول", 403) };
  return { user };
}
