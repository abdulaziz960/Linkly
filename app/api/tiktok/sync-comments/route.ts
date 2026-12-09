import { getCurrentUser } from "../../../../lib/auth";
import { syncTikTokComments } from "../../../../lib/tiktok-comments";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Pulls the recent comments on the connected TikTok account's posts into the inbox. */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (!(await userHasViewPermission(user, "settings"))) return jsonError("لا تملك صلاحية الوصول لإعدادات القنوات.", 403);
  const result = await syncTikTokComments(user.tenantId);
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk(result);
}
