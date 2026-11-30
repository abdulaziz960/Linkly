import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { userHasViewPermission } from "../../../lib/permissions-server";
import { isClinic } from "../../../lib/clinic";
import { isTrustedOrigin } from "../../../lib/origin-guard";
import { jsonError } from "../_utils/json";

export const OWNER_ROLE = "مالك الحساب";

/** The signed-in user of a clinic who may use the appointments (the leads section's permission). */
export async function clinicUser(request: NextRequest, options: { write?: boolean; allowOff?: boolean } = {}) {
  if (options.write && !isTrustedOrigin(request)) return { error: jsonError("الطلب مرفوض (مصدر غير موثوق)", 403) };
  const user = await getCurrentUser();
  if (!user) return { error: jsonError("يلزم تسجيل الدخول", 401) };
  if (!(await userHasViewPermission(user, "pipeline"))) return { error: jsonError("لا تملك صلاحية الوصول", 403) };
  if (!options.allowOff && !(await isClinic(user.tenantId))) return { error: jsonError("نظام العيادة غير مفعّل لهذا الحساب", 403) };
  return { user };
}
