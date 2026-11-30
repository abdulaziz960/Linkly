import { NextRequest } from "next/server";
import { getClinicSettings, saveClinicSettings } from "../../../../lib/clinic";
import { canOpenMedicalFiles } from "../../../../lib/clinic-patients";
import { getCurrentUser } from "../../../../lib/auth";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { jsonError, jsonOk } from "../../_utils/json";
import { clinicUser, OWNER_ROLE } from "../_access";

export const runtime = "nodejs";

/** Whether this workspace is a clinic: any signed-in person may ask (the auto-reply builder and the menu need it). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  const settings = await getClinicSettings(user.tenantId);
  const medical = settings.enabled && (await userHasViewPermission(user, "pipeline")) && (await canOpenMedicalFiles(user));
  return jsonOk({ settings, owner: user.role === OWNER_ROLE, medical });
}

/** Switching the clinic on or off, and how far ahead patients may book: the owner only. */
export async function PUT(request: NextRequest) {
  const auth = await clinicUser(request, { write: true, allowOff: true });
  if (auth.error) return auth.error;
  if (auth.user!.role !== OWNER_ROLE) return jsonError("إعدادات العيادة متاحة لمالك الحساب فقط", 403);
  const body = (await request.json().catch(() => null)) as { enabled?: unknown; bookingDays?: unknown } | null;
  const result = await saveClinicSettings(auth.user!.tenantId, body ?? {});
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({ settings: result.settings });
}
