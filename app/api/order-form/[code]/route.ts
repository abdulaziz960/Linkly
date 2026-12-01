import { randomBytes } from "crypto";
import { NextRequest } from "next/server";
import { findOpenForm } from "../../../../lib/car-order-form";
import { cleanCar, cleanCity, cleanEmail, cleanNotes, listCarOrders, saveCarOrder } from "../../../../lib/car-orders";
import { parsePaymentMethod } from "../../../../lib/car-order-types";
import { cleanColor, cleanPrice, cleanTrim, findCarItem } from "../../../../lib/car-catalog";
import { consumeRateLimit, requestIdentifier } from "../../../../lib/rate-limit";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { isValidEmail, isValidSaudiPhone } from "../../../../lib/validation";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";
export const maxDuration = 60;

/** A second press of the button, or a reload, within this time is the same request. */
const REPEAT_WINDOW_MS = 10 * 60_000;

const digits = (phone: string) => phone.replace(/\D/g, "").slice(-9);

/**
 * A visitor sends a showroom's order form. Public: guarded by origin, a hidden field, and limits per visitor, per
 * phone and per showroom (each request may send the customer a WhatsApp welcome).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const form = await findOpenForm((await params).code);
  if (!form) return jsonError("هذا النموذج غير متاح.", 404);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return jsonError("طلب غير صالح", 400);
  // The hidden field is filled only by bots.
  if (body.website) return jsonOk({ received: true });

  const name = typeof body.customerName === "string" ? body.customerName.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 100) : "";
  const phone = typeof body.customerPhone === "string" ? body.customerPhone.trim() : "";
  const car = cleanCar(body.car);
  const paymentMethod = parsePaymentMethod(body.paymentMethod ?? "");
  const email = cleanEmail(body.email);
  if (name.length < 2) return jsonError("اكتب الاسم الكامل", 400);
  if (!isValidSaudiPhone(phone)) return jsonError("اكتب رقم جوال صحيحًا يبدأ بـ 05", 400);
  if (!car) return jsonError(form.cars.length ? "اختر السيارة" : "اكتب السيارة المطلوبة", 400);
  // A car from the list takes its trim, colours and price from the showroom's own row; any other (it came with the
  // link from the website) keeps what it came with.
  const listed = form.cars.filter((item) => item.name === car);
  const chosenTrim = cleanTrim(body.trim);
  const item = findCarItem(form.cars, car, chosenTrim);
  if (listed.length && !item && !chosenTrim) return jsonError("اختر الفئة", 400);
  const color = cleanColor(body.color);
  if (item?.colors.length && !color) return jsonError("اختر اللون", 400);
  const trim = item ? item.trim : chosenTrim;
  const price = item?.price || cleanPrice(body.price);
  if (!paymentMethod) return jsonError("اختر طريقة الدفع", 400);
  if (email && !isValidEmail(email)) return jsonError("البريد الإلكتروني غير صحيح", 400);

  const tooMany = "محاولات كثيرة. حاول مرة أخرى بعد قليل.";
  const visitor = await consumeRateLimit("order-form", requestIdentifier(request), 10, 10 * 60_000);
  if (!visitor.allowed) return jsonError(tooMany, 429);

  const repeated = (await listCarOrders(form.tenantId)).some((order) => digits(order.customerPhone) === digits(phone) && order.car === car && order.paymentMethod === paymentMethod && order.trim === trim && order.color === color && Date.now() - Date.parse(order.createdAt) < REPEAT_WINDOW_MS);
  if (repeated) return jsonOk({ received: true });

  const perPhone = await consumeRateLimit("order-form-phone", `${form.tenantId}:${digits(phone)}`, 5, 60 * 60_000);
  const perShowroom = await consumeRateLimit("order-form-all", form.tenantId, 200, 60 * 60_000);
  if (!perPhone.allowed || !perShowroom.allowed) return jsonError(tooMany, 429);

  try {
    // The number lets the showroom's own system (899) follow this request like the ones it sends itself.
    const orderNumber = `LK-${randomBytes(4).toString("hex").toUpperCase()}`;
    const result = await saveCarOrder(form.tenantId, {
      customerPhone: phone, customerName: name, orderNumber, paymentMethod, car, trim, color, price, status: "",
      email, city: cleanCity(body.city), notes: cleanNotes(body.notes), assignee: {}
    }, { name: "نموذج الطلب", fromSystem: false, welcome: true });
    return result.ok ? jsonOk({ received: true }) : jsonError("تعذر إرسال الطلب، حاول مرة أخرى.", 500);
  } catch (error) {
    console.error("Order form request failed", error);
    return jsonError("تعذر إرسال الطلب، حاول مرة أخرى.", 500);
  }
}
