import { NextRequest } from "next/server";
import { listCarOrders, cleanCar, cleanOrderNumber, saveCarOrder } from "../../../lib/car-orders";
import { parsePaymentMethod } from "../../../lib/car-order-types";
import { cleanColor, cleanPrice, cleanTrim } from "../../../lib/car-catalog";
import { isTrustedOrigin } from "../../../lib/origin-guard";
import { prisma } from "../../../lib/prisma";
import { getEmployeeForUser, getVisibleAssigneeNames } from "../../../lib/permissions-server";
import { jsonError, jsonOk } from "../_utils/json";
import { carShowroomUser } from "./access";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET() {
  const access = await carShowroomUser();
  if (access.error) return access.error;
  const { user } = access;
  const assignees = await getVisibleAssigneeNames(user, await getEmployeeForUser(user));
  // Only the owner hands a customer to an employee (app/api/conversations/[id]), so only they get the names.
  const employees = user.role === "مالك الحساب"
    ? (await prisma.employee.findMany({ where: { tenantId: user.tenantId, status: { not: "مُزال" } }, select: { name: true }, orderBy: { name: "asc" } })).map((employee) => employee.name)
    : null;
  return jsonOk({ orders: await listCarOrders(user.tenantId, assignees), employees });
}

/** A request an employee adds by hand (a customer who came to the showroom or wrote on WhatsApp). */
export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const access = await carShowroomUser();
  if (access.error) return access.error;
  const { user } = access;
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const phone = typeof body.customerPhone === "string" ? body.customerPhone.trim() : "";
  const car = cleanCar(body.car);
  const paymentMethod = parsePaymentMethod(body.paymentMethod ?? "");
  if (!phone) return jsonError("اكتب جوال العميل", 400);
  if (!paymentMethod) return jsonError("اختر طريقة الدفع", 400);
  const orderNumber = cleanOrderNumber(body.orderNumber);
  if (orderNumber && (await listCarOrders(user.tenantId)).some((order) => order.orderNumber === orderNumber)) return jsonError("يوجد طلب بهذا الرقم", 409);
  // An employee who is not the owner keeps the customer they add.
  const employee = user.role === "مالك الحساب" ? null : await getEmployeeForUser(user);
  const result = await saveCarOrder(user.tenantId, {
    customerPhone: phone,
    customerName: typeof body.customerName === "string" ? body.customerName.trim().slice(0, 100) : undefined,
    orderNumber, paymentMethod, car, status: "",
    trim: cleanTrim(body.trim), color: cleanColor(body.color), price: cleanPrice(body.price),
    assignee: employee ? { email: employee.email } : {}
  }, { name: user.name || "موظف", fromSystem: false });
  if (!result.ok) return jsonError(result.error.startsWith("customerPhone") ? "رقم الجوال غير صالح" : "تعذر حفظ الطلب", 400);
  return jsonOk({ order: result.order });
}
