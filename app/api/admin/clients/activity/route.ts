import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { getTenantActivity, setTenantActivity } from "../../../../../lib/tenant-activity";
import { saveClinicSettings } from "../../../../../lib/clinic";
import { ACTIVITY_LABELS, isBusinessActivity } from "../../../../../lib/business-activity";
import { getSubscriptionForTenant, logAdminAction } from "../../../../../lib/subscriptions";
import { recordAdminAction } from "../../../../../lib/admin-audit";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { jsonError, jsonOk } from "../../../_utils/json";

export const runtime = "nodejs";

/** `{ tenantId, activity: BusinessActivity | null }` - the kind of business a client is; it shapes what its plan shows and allows. */
export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);

  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const body = (await request.json().catch(() => null)) as { tenantId?: unknown; activity?: unknown } | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  const activity = isBusinessActivity(body?.activity) ? body.activity : null;
  if (!tenantId || (activity === null && body?.activity !== null)) return jsonError("حدد العميل والنشاط");

  const subscription = await getSubscriptionForTenant(tenantId);
  if (!subscription) return jsonError("العميل غير موجود", 404);

  const previous = await getTenantActivity(tenantId);
  await setTenantActivity(tenantId, activity, admin.name);
  // The client cannot switch the appointments on itself, so becoming a clinic does it (and leaving undoes it; nothing is deleted).
  if (activity === "clinic" || previous === "clinic") await saveClinicSettings(tenantId, { enabled: activity === "clinic" });
  const label = activity ? ACTIVITY_LABELS[activity].ar : "بدون نشاط";
  await logAdminAction(tenantId, subscription.companyName, `تغيير نشاط العميل إلى «${label}» بواسطة ${admin.name}`);
  await recordAdminAction(admin, "set-client-activity", { type: "tenant", id: tenantId }, JSON.stringify({ subject: subscription.companyName, activity: label }));
  return jsonOk({ activity });
}
