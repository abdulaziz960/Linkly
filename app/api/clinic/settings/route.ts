import { NextRequest } from "next/server";
import { getClinicSettings, saveClinicSettings } from "../../../../lib/clinic";
import { canOpenMedicalFiles } from "../../../../lib/clinic-patients";
import { getCurrentUser } from "../../../../lib/auth";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { isPlatformWorkspace } from "../../../../lib/plan-grants";
import { jsonError, jsonOk } from "../../_utils/json";
import { clinicUser, OWNER_ROLE } from "../_access";

export const runtime = "nodejs";

/** Whether this workspace is a clinic: any signed-in person may ask (the auto-reply builder and the menu need it). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  const settings = await getClinicSettings(user.tenantId);
  const medical = settings.enabled && (await userHasViewPermission(user, "pipeline")) && (await canOpenMedicalFiles(user));
  const owner = user.role === OWNER_ROLE;
  // Only Linkly's own account is offered the switch; a customer's clinic comes on at sign-up.
  const canSwitch = owner && (await isPlatformWorkspace(user.tenantId));
  return jsonOk({ settings, owner, medical, canSwitch });
}

/** How far ahead patients may book: the owner. Switching the clinic on or off: Linkly's own account only. */
export async function PUT(request: NextRequest) {
  const auth = await clinicUser(request, { write: true, allowOff: true });
  if (auth.error) return auth.error;
  if (auth.user!.role !== OWNER_ROLE) return jsonError("إعدادات العيادة متاحة لمالك الحساب فقط", 403);
  const body = (await request.json().catch(() => null)) as { enabled?: unknown; bookingDays?: unknown } | null;
  if (body?.enabled !== undefined && !(await isPlatformWorkspace(auth.user!.tenantId))) return jsonError("تفعيل نظام العيادة وإيقافه يتم من إدارة لنكلي", 403);
  const result = await saveClinicSettings(auth.user!.tenantId, body ?? {});
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({ settings: result.settings });
}
