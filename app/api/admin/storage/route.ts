import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../lib/admin-audit";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { saveGbPrice, saveStorageCapacities } from "../../../../lib/storage-usage";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

/** مساحة التخزين المحددة لكل باقة، وسعر الجيجا الإضافية. */
export async function PUT(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("billing");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const body = (await request.json().catch(() => null)) as { capacities?: unknown; gbPrice?: unknown } | null;
  const result = await saveStorageCapacities(body?.capacities);
  if (!result.ok) return jsonError(result.error, 400);
  const price = body?.gbPrice === undefined ? null : await saveGbPrice(body.gbPrice);
  if (price && !price.ok) return jsonError(price.error, 400);
  await recordAdminAction(admin, "update-storage-capacity", { type: "plan", id: "storage" }, JSON.stringify({ capacities: result.capacities, gbPrice: price?.price }));
  return jsonOk({ capacities: result.capacities });
}
