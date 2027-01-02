import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../lib/admin-audit";
import { saveExtraPrices } from "../../../../lib/extras-price-store";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

/** `{ user: number, workspace: number }`: the usual monthly price of an extra user and an extra workspace. */
export async function PUT(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("billing");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const result = await saveExtraPrices(await request.json().catch(() => null));
  if (!result.ok) return jsonError(result.error, 400);
  await recordAdminAction(admin, "update-extra-prices", { type: "plan", id: "extras" }, JSON.stringify(result.prices));
  return jsonOk(result.prices);
}
