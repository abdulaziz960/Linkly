import { NextRequest } from "next/server";
import { countFormCars, formCarLimit, getOrderForm, saveOrderForm } from "../../../../lib/car-order-form";
import { getAppOrigin } from "../../../../lib/app-url";
import { carNames, cleanCarItems } from "../../../../lib/car-catalog";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { activityUpgradeTarget } from "../../../../lib/business-activity";
import { limitReachedMessage } from "../../../../lib/plan-access";
import { getTenantGrants } from "../../../../lib/plan-grants";
import { jsonError, jsonOk } from "../../_utils/json";
import { carShowroomUser } from "../access";

export const runtime = "nodejs";

/** The owner of a car showroom. */
async function formOwner() {
  const access = await carShowroomUser();
  if (access.error) return access;
  if (access.user.role !== "مالك الحساب") return { error: jsonError("إعدادات النموذج متاحة لمالك الحساب فقط", 403) };
  return access;
}

export async function GET(request: NextRequest) {
  const access = await formOwner();
  if (access.error) return access.error;
  return jsonOk({ form: await getOrderForm(access.user.tenantId), origin: getAppOrigin(request), carLimit: await formCarLimit(access.user.tenantId) });
}

export async function PUT(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const access = await formOwner();
  if (access.error) return access.error;
  const body = ((await request.json().catch(() => null)) ?? {}) as { enabled?: unknown; cars?: unknown };
  const { tenantId } = access.user;
  const cars = cleanCarItems(body.cars);
  const [limit, before] = await Promise.all([formCarLimit(tenantId), countFormCars(tenantId)]);
  const count = carNames(cars).length;
  // Over the cap (after a smaller package) the list may be switched or trimmed, never grown.
  if (limit !== null && count > limit && count > before) {
    const grants = await getTenantGrants(tenantId);
    const target = grants.activity ? activityUpgradeTarget(grants.activity, "cars", limit) ?? undefined : undefined;
    return jsonError(limitReachedMessage("cars", limit, target), 403);
  }
  const form = await saveOrderForm(tenantId, { enabled: body.enabled === true, cars });
  return jsonOk({ form, origin: getAppOrigin(request), carLimit: limit });
}
