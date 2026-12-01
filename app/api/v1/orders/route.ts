import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest } from "../../../../lib/developer-api";
import { consumeRateLimit } from "../../../../lib/rate-limit";
import { cleanCar, cleanCity, cleanEmail, cleanNotes, cleanOrderNumber, cleanStatus, saveCarOrder } from "../../../../lib/car-orders";
import { parsePaymentMethod } from "../../../../lib/car-order-types";
import { cleanColor, cleanPrice, cleanTrim } from "../../../../lib/car-catalog";
import { withCors } from "../../_utils/cors";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function OPTIONS() {
  return withCors(new NextResponse(null, { status: 204 }));
}

const fail = (error: string, status: number, headers?: HeadersInit) => withCors(NextResponse.json({ ok: false, error }, { status, headers }));

/** A car showroom's customer request from its website or system: a new order number creates it, a known one updates it. */
export async function POST(request: NextRequest) {
  const auth = await authenticateApiRequest(request);
  if (!auth) return fail("Invalid or missing API key", 401);
  const rateLimit = await consumeRateLimit("public-api", auth.rawKey, 60, 60_000);
  if (!rateLimit.allowed) return fail("Too many requests", 429, { "Retry-After": String(rateLimit.retryAfterSeconds) });

  const raw = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  if (!body) return fail("Send a JSON body", 400);
  const stringOf = (key: string) => {
    const value = body[key];
    return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  };

  const orderNumber = cleanOrderNumber(body.orderNumber);
  if (!orderNumber) return fail("orderNumber is required", 400);
  const paymentMethod = parsePaymentMethod(body.paymentMethod ?? "");
  if (paymentMethod === null) return fail("paymentMethod must be one of: cash, finance, tamara (or كاش، تمويل، تمارا)", 400);

  try {
    const result = await saveCarOrder(auth.tenantId, {
      customerPhone: stringOf("customerPhone"),
      customerName: stringOf("customerName").slice(0, 100) || undefined,
      orderNumber,
      paymentMethod,
      car: cleanCar(body.car),
      trim: cleanTrim(body.trim),
      color: cleanColor(body.color),
      price: cleanPrice(body.price),
      status: cleanStatus(body.status),
      email: cleanEmail(body.email),
      city: cleanCity(body.city),
      notes: cleanNotes(body.notes),
      assignee: { email: stringOf("assigneeEmail"), externalId: stringOf("assigneeId"), name: stringOf("assigneeName") }
    }, { name: "نظام المعرض", fromSystem: true });
    if (!result.ok) return fail(result.error, 400);
    const { order } = result;
    return withCors(NextResponse.json({
      ok: true,
      data: { orderId: order.id, orderNumber: order.orderNumber, created: result.created, status: order.status, conversationId: order.conversationId, assignment: result.assignment, ...(result.welcome ? { welcome: result.welcome } : {}) }
    }));
  } catch (error) {
    console.error("Order intake failed", error);
    return fail("Unable to save the order", 500);
  }
}
