import { NextRequest } from "next/server";
import { cleanCar, cleanStatus, getCarOrder, updateCarOrder } from "../../../../lib/car-orders";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { getEmployeeForUser, getVisibleAssigneeNames } from "../../../../lib/permissions-server";
import { jsonError, jsonOk } from "../../_utils/json";
import { carShowroomUser } from "../access";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const access = await carShowroomUser();
  if (access.error) return access.error;
  const { user } = access;
  const { id } = await params;
  const current = await getCarOrder(user.tenantId, id);
  const assignees = await getVisibleAssigneeNames(user, await getEmployeeForUser(user));
  // An employee changes the requests of the customers they may see, and no others.
  if (!current || (assignees && !assignees.includes(current.assignee))) return jsonError("الطلب غير موجود", 404);
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  // The payment method is what the customer chose: it is not editable here (lib/car-orders.ts).
  const order = await updateCarOrder(user.tenantId, id, {
    status: body.status === undefined ? undefined : cleanStatus(body.status),
    car: body.car === undefined ? undefined : cleanCar(body.car)
  }, { name: user.name || "موظف" });
  return order ? jsonOk({ order }) : jsonError("الطلب غير موجود", 404);
}
