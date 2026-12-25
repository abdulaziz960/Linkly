import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { loadVisitorsNow } from "../../../../../lib/visit-store";
import { jsonError, jsonOk } from "../../../_utils/json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Who is on the website at this moment. The analytics page asks again every few seconds while it is open.
export async function GET() {
  if (!(await requirePlatformAdmin("content")) && !(await requirePlatformAdmin("tech"))) return jsonError("لا تملك صلاحية الوصول", 403);
  return jsonOk(await loadVisitorsNow());
}
