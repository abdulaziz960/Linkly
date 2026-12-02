import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../lib/admin-audit";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { saveStorageCapacities } from "../../../../lib/storage-usage";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

/** مساحة التخزين المحددة لكل باقة (للعرض فقط). */
export async function PUT(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("billing");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const body = (await request.json().catch(() => null)) as { capacities?: unknown } | null;
  const result = await saveStorageCapacities(body?.capacities);
  if (!result.ok) return jsonError(result.error, 400);
  await recordAdminAction(admin, "update-storage-capacity", { type: "plan", id: "storage" }, JSON.stringify(result.capacities));
  return jsonOk({ capacities: result.capacities });
}
