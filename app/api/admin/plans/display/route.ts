import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../../lib/admin-audit";
import { getPlans } from "../../../../../lib/plans";
import { getPricingDisplay, saveActivities, saveCardText, saveFeatured, savePlanText, type SaveResult } from "../../../../../lib/pricing-display-store";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { jsonError, jsonOk } from "../../../_utils/json";

export const runtime = "nodejs";

/** Saves one part of how packages are shown: a plan's texts, the highlighted plan, the activities, or one card. */
export async function PUT(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("billing");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const section = typeof body.section === "string" ? body.section : "";
  const plans = await getPlans();
  const plan = plans.find((item) => item.name === body.plan);

  let result: SaveResult;
  if (section === "featured") result = await saveFeatured(body.featured, plans);
  else if (section === "activities") result = await saveActivities(body.activities);
  else if (section === "plan" || section === "card") {
    if (!plan) return jsonError("الباقة غير موجودة", 404);
    result = section === "plan" ? await savePlanText(plan, body.text) : await saveCardText(body.activity, plan, body.items);
  } else return jsonError("طلب غير معروف", 400);

  if (!result.ok) return jsonError(result.error, 400);
  await recordAdminAction(admin, "update-pricing-display", { type: "plan", id: plan?.id ?? section }, JSON.stringify({ section, plan: plan?.name, activity: section === "card" ? body.activity : undefined }));
  return jsonOk(await getPricingDisplay());
}
