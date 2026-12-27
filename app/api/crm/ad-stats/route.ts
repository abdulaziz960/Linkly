import { NextRequest } from "next/server";
import { getAdLeadStats } from "../../../../lib/ad-lead-stats";
import { getCurrentUser } from "../../../../lib/auth";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { catalogExtraBlockedMessage } from "../../../../lib/plan-access-server";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

/** The campaigns, ad groups and ads that brought the most leads, for the leads page stats. */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (!(await userHasViewPermission(user, "pipeline"))) return jsonError("لا تملك صلاحية الوصول", 403);
  const locked = await catalogExtraBlockedMessage(user.tenantId, "leadStats");
  if (locked) return jsonError(locked, 403);
  const params = new URL(request.url).searchParams;
  return jsonOk(await getAdLeadStats(user.tenantId, { from: params.get("from") ?? "", to: params.get("to") ?? "", platform: params.get("platform") ?? "" }));
}
