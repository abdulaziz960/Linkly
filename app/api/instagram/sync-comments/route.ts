import { getCurrentUser } from "../../../../lib/auth";
import { syncInstagramComments } from "../../../../lib/instagram-comments-sync";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Pulls the recent comments on the connected Instagram account's posts into the inbox. */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (!(await userHasViewPermission(user, "settings"))) return jsonError("لا تملك صلاحية الوصول لإعدادات القنوات.", 403);
  const result = await syncInstagramComments(user.tenantId);
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk(result);
}
