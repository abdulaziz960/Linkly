// A car showroom's customer requests: each customer may have several, each with its payment method and status.
// They arrive from the showroom's website or system (app/api/v1/orders) or are added by an employee, and a change
// made here is told to the showroom's system (the order.created / order.updated webhooks).

import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { triggerWebhookEvent } from "./webhooks";
import { isViewLockedForTenant } from "./plan-access-server";
import { getTenantActivity } from "./tenant-activity";
import { assignConversationFromCrm, type CrmAssignResult, type CrmEmployeeRef } from "./crm-assignment";
import { openApiConversation } from "./developer-api";
import { sendExternalLeadWelcomeReport } from "./lead-welcome";
import { addConversationNote, welcomeNote } from "./lead-welcome-note";
import { setLeadStatus } from "./tiktok-events";
import { isValidSaudiPhone } from "./validation";
import { formatPrice } from "./car-catalog";
import { CANCELLED_STATUS, NEW_STATUS, PAYMENT_LABELS, SOLD_STATUS, type CarOrder, type PaymentMethod } from "./car-order-types";

let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= (async () => {
    await ensureSchema();
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS car_orders (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL DEFAULT '',
      order_number TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT '',
      car TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    // Added after the table first shipped; a second run finds the column and the error is ignored.
    for (const column of ["email TEXT NOT NULL DEFAULT ''", "city TEXT NOT NULL DEFAULT ''", "notes TEXT NOT NULL DEFAULT ''", "trim TEXT NOT NULL DEFAULT ''", "color TEXT NOT NULL DEFAULT ''", "price TEXT NOT NULL DEFAULT ''"]) {
      await prisma.$executeRawUnsafe(`ALTER TABLE car_orders ADD COLUMN ${column}`).catch(() => undefined);
    }
    // One request per number in a workspace, so a resend updates it instead of adding another.
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS car_orders_number ON car_orders (tenant_id, order_number) WHERE order_number <> ''`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS car_orders_tenant ON car_orders (tenant_id, created_at)`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

type Row = { id: string; conversation_id: string; order_number: string; payment_method: string; car: string; trim: string; color: string; price: string; status: string; email: string; city: string; notes: string; created_at: string; updated_at: string };

async function withCustomers(tenantId: string, rows: Row[]): Promise<CarOrder[]> {
  if (!rows.length) return [];
  const conversations = await prisma.conversation.findMany({
    where: { tenantId, id: { in: [...new Set(rows.map((row) => row.conversation_id))] } },
    select: { id: true, assignee: true, customer: { select: { name: true, phone: true } } }
  });
  const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]));
  return rows.flatMap((row) => {
    const conversation = byId.get(row.conversation_id);
    // A request whose conversation was deleted goes with it.
    if (!conversation) return [];
    return [{
      id: row.id, conversationId: row.conversation_id, orderNumber: row.order_number, paymentMethod: row.payment_method as PaymentMethod,
      car: row.car, trim: row.trim, color: row.color, price: row.price, status: row.status, email: row.email, city: row.city, notes: row.notes, createdAt: row.created_at, updatedAt: row.updated_at,
      customerName: conversation.customer.name, customerPhone: conversation.customer.phone,
      assignee: conversation.assignee === "بدون موظف" ? "" : conversation.assignee
    }];
  });
}

const MAX_LISTED = 2000;

/** The workspace's requests, newest first. `assignees` limits them to the conversations those people may see. */
export async function listCarOrders(tenantId: string, assignees?: string[]): Promise<CarOrder[]> {
  await ensureTable();
  const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM car_orders WHERE tenant_id = ${tenantId} ORDER BY created_at DESC LIMIT ${MAX_LISTED}`;
  const orders = await withCustomers(tenantId, rows);
  return assignees ? orders.filter((order) => assignees.includes(order.assignee)) : orders;
}

async function findRow(tenantId: string, by: { id: string } | { orderNumber: string }): Promise<Row | null> {
  await ensureTable();
  const rows = "id" in by
    ? await prisma.$queryRaw<Row[]>`SELECT * FROM car_orders WHERE tenant_id = ${tenantId} AND id = ${by.id} LIMIT 1`
    : await prisma.$queryRaw<Row[]>`SELECT * FROM car_orders WHERE tenant_id = ${tenantId} AND order_number = ${by.orderNumber} LIMIT 1`;
  return rows[0] ?? null;
}

export async function getCarOrder(tenantId: string, id: string): Promise<CarOrder | null> {
  const row = await findRow(tenantId, { id });
  return row ? (await withCustomers(tenantId, [row]))[0] ?? null : null;
}

const clean = (value: unknown, max: number) => (typeof value === "string" || typeof value === "number" ? String(value).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "");

export const cleanOrderNumber = (value: unknown) => clean(value, 60);
export const cleanCar = (value: unknown) => clean(value, 120);
export const cleanStatus = (value: unknown) => clean(value, 40);
export const cleanEmail = (value: unknown) => clean(value, 120);
export const cleanCity = (value: unknown) => clean(value, 60);
export const cleanNotes = (value: unknown) => clean(value, 500);

// ---- Telling the showroom's system

/** Sends an order event to the workspace's webhooks, when its package includes connecting outside systems. */
export async function notifyOrder(tenantId: string, event: "order.created" | "order.updated", order: CarOrder, changedBy: string, previousStatus?: string) {
  try {
    if (await isViewLockedForTenant(tenantId, "developers")) return;
    const employee = order.assignee ? await prisma.employee.findFirst({ where: { tenantId, name: order.assignee }, select: { email: true } }) : null;
    await triggerWebhookEvent(tenantId, event, {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      ...(previousStatus !== undefined ? { previousStatus } : {}),
      paymentMethod: order.paymentMethod ? PAYMENT_LABELS[order.paymentMethod].ar : "",
      car: order.car,
      trim: order.trim,
      color: order.color,
      price: order.price,
      email: order.email,
      city: order.city,
      notes: order.notes,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      assigneeName: order.assignee,
      assigneeEmail: employee?.email ?? "",
      conversationId: order.conversationId,
      changedBy,
      changedAt: order.updatedAt
    });
  } catch (error) {
    console.error(`Order webhook failed for ${order.id}`, error);
  }
}

/** The conversation moved to another employee: the showroom's system hears it for every request still open on it. */
export async function notifyOrderAssignment(tenantId: string, conversationId: string, changedBy: string) {
  try {
    if ((await getTenantActivity(tenantId)) !== "cars") return;
    await ensureTable();
    const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM car_orders WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND status NOT IN (${SOLD_STATUS}, ${CANCELLED_STATUS})`;
    const now = new Date().toISOString();
    for (const order of await withCustomers(tenantId, rows)) await notifyOrder(tenantId, "order.updated", { ...order, updatedAt: now }, changedBy);
  } catch (error) {
    console.error(`Order assignment webhook failed for ${conversationId}`, error);
  }
}

/** A sale marks the customer as won, so the connected ad platforms hear about it like any other won lead. */
async function markSold(tenantId: string, conversationId: string, actor: string) {
  const result = await setLeadStatus({ tenantId, conversationId, status: "فاز", actor }).catch((error) => ({ ok: false as const, error: String(error), code: 500 }));
  if (!result.ok) console.error(`Could not mark ${conversationId} as sold: ${result.error}`);
}

// ---- Changes

export type OrderChanges = { status?: string; paymentMethod?: PaymentMethod; car?: string; trim?: string; color?: string; price?: string; email?: string; city?: string; notes?: string };

const CHANGE_LABELS: Record<keyof OrderChanges, string> = { status: "الحالة", paymentMethod: "طريقة الدفع", car: "السيارة", trim: "الفئة", color: "اللون", price: "السعر", email: "البريد", city: "المدينة", notes: "ملاحظات العميل" };

/**
 * The payment method is the customer's own choice: once a request has one it never changes. It can only be filled in,
 * by the showroom's system, for a request that arrived without it.
 *
 * Saves what changed on a request and notes it in the conversation. A change made in Linkly is told to the showroom's
 * system; one that came from that system is not sent back to it.
 */
export async function updateCarOrder(tenantId: string, id: string, changes: OrderChanges, by: { name: string; fromSystem?: boolean }): Promise<CarOrder | null> {
  const before = await findRow(tenantId, { id });
  if (!before) return null;
  const next = {
    status: changes.status || before.status,
    paymentMethod: before.payment_method || (by.fromSystem ? changes.paymentMethod ?? "" : ""),
    car: changes.car === undefined ? before.car : changes.car,
    trim: changes.trim ?? before.trim,
    color: changes.color ?? before.color,
    price: changes.price ?? before.price,
    email: changes.email ?? before.email,
    city: changes.city ?? before.city,
    notes: changes.notes ?? before.notes
  };
  const changed = ([["status", before.status], ["paymentMethod", before.payment_method], ["car", before.car], ["trim", before.trim], ["color", before.color], ["price", before.price], ["email", before.email], ["city", before.city], ["notes", before.notes]] as const).filter(([key, old]) => next[key] !== old).map(([key]) => key);
  if (!changed.length) return getCarOrder(tenantId, id);
  const now = new Date().toISOString();
  await prisma.$executeRaw`UPDATE car_orders SET status = ${next.status}, payment_method = ${next.paymentMethod}, car = ${next.car}, trim = ${next.trim}, color = ${next.color}, price = ${next.price}, email = ${next.email}, city = ${next.city}, notes = ${next.notes}, updated_at = ${now} WHERE id = ${id} AND tenant_id = ${tenantId}`;
  const order = await getCarOrder(tenantId, id);
  if (!order) return null;
  const details = changed.map((key) => `${CHANGE_LABELS[key]}: ${key === "paymentMethod" ? PAYMENT_LABELS[order.paymentMethod].ar : order[key]}`).join("، ");
  await addConversationNote(order.conversationId, `تحديث الطلب ${order.orderNumber ? `رقم ${order.orderNumber} ` : ""}${by.fromSystem ? "من نظام المعرض" : `بواسطة ${by.name}`}: ${details}`);
  if (changed.includes("status") && order.status === SOLD_STATUS) await markSold(tenantId, order.conversationId, by.name);
  if (!by.fromSystem) await notifyOrder(tenantId, "order.updated", order, by.name, changed.includes("status") ? before.status : undefined);
  return order;
}

export type NewOrder = {
  customerPhone: string;
  customerName?: string;
  orderNumber: string;
  paymentMethod: PaymentMethod;
  car: string;
  status: string;
  trim?: string;
  color?: string;
  price?: string;
  email?: string;
  city?: string;
  notes?: string;
  assignee: CrmEmployeeRef;
};

/** Who is saving: their system's changes are not sent back to it; a customer from the website or the form is welcomed. */
export type OrderSource = { name: string; fromSystem: boolean; welcome?: boolean };

export type OrderResult =
  | { ok: true; created: boolean; order: CarOrder; assignment: CrmAssignResult | null; welcome?: string }
  | { ok: false; error: string };

const hasEmployee = (ref: CrmEmployeeRef) => Boolean(ref.email || ref.externalId || ref.name);

/**
 * A new request, or - when its number is already here - an update of it. Only a new one writes the customer's message
 * and sends the welcome; an update changes the request (and its employee) quietly.
 */
export async function saveCarOrder(tenantId: string, input: NewOrder, source: OrderSource): Promise<OrderResult> {
  await ensureTable();
  const now = new Date().toISOString();
  const id = `car-${randomUUID()}`;
  let existing = input.orderNumber ? await findRow(tenantId, { orderNumber: input.orderNumber }) : null;

  if (!existing) {
    if (!isValidSaudiPhone(input.customerPhone)) return { ok: false, error: "customerPhone must be a valid Saudi mobile number" };
    // The number is taken first: two sends of the same new request cannot both create it.
    const claimed = await prisma.$executeRaw`INSERT INTO car_orders (id, tenant_id, conversation_id, order_number, payment_method, car, trim, color, price, status, email, city, notes, created_at, updated_at) VALUES (${id}, ${tenantId}, '', ${input.orderNumber}, ${input.paymentMethod}, ${input.car}, ${input.trim ?? ""}, ${input.color ?? ""}, ${input.price ?? ""}, ${input.status || NEW_STATUS}, ${input.email ?? ""}, ${input.city ?? ""}, ${input.notes ?? ""}, ${now}, ${now}) ON CONFLICT DO NOTHING`;
    if (!claimed) existing = await findRow(tenantId, { orderNumber: input.orderNumber });
  }

  if (existing) {
    if (!existing.conversation_id) return { ok: false, error: "This order is still being saved, send it again in a moment" };
    const assignment = hasEmployee(input.assignee)
      ? await assignConversationFromCrm({ tenantId, conversationId: existing.conversation_id, ref: input.assignee, reassign: true })
      : null;
    const order = await updateCarOrder(tenantId, existing.id, { status: input.status || undefined, paymentMethod: input.paymentMethod || undefined, car: input.car || undefined, trim: input.trim || undefined, color: input.color || undefined, price: input.price || undefined, email: input.email || undefined, city: input.city || undefined, notes: input.notes || undefined }, source);
    return order ? { ok: true, created: false, order, assignment } : { ok: false, error: "The order's conversation no longer exists" };
  }

  const headline = ["طلب جديد", input.orderNumber ? `رقم ${input.orderNumber}` : "", input.paymentMethod ? PAYMENT_LABELS[input.paymentMethod].ar : "", input.car].filter(Boolean).join(" - ");
  const specs = [input.trim ? `الفئة: ${input.trim}` : "", input.color ? `اللون: ${input.color}` : "", input.price ? `السعر: ${formatPrice(input.price)}` : ""].filter(Boolean).join("، ");
  const summary = [headline, specs, input.city ? `المدينة: ${input.city}` : "", input.email ? `البريد: ${input.email}` : "", input.notes ? `ملاحظات: ${input.notes}` : ""].filter(Boolean).join("\n");
  let conversationId = "";
  try {
    ({ conversationId } = await openApiConversation(tenantId, { customerPhone: input.customerPhone, customerName: input.customerName, text: summary }));
    await prisma.$executeRaw`UPDATE car_orders SET conversation_id = ${conversationId} WHERE id = ${id}`;
  } catch (error) {
    await prisma.$executeRaw`DELETE FROM car_orders WHERE id = ${id}`;
    throw error;
  }
  // A new request brings a finished chat back to the team's open list.
  await prisma.conversation.updateMany({ where: { id: conversationId, tenantId, status: "closed" }, data: { status: "unassigned", assignee: "بدون موظف" } });
  // A new request must not take a customer from whoever is already working with them.
  const assignment = hasEmployee(input.assignee) ? await assignConversationFromCrm({ tenantId, conversationId, ref: input.assignee }) : null;
  // The welcome is for customers who came through the website; one an employee adds is already being talked to.
  const welcome = (source.welcome ?? source.fromSystem) ? await sendExternalLeadWelcomeReport({ tenantId, phone: input.customerPhone, name: input.customerName || "", summary }) : null;
  const note = welcome ? welcomeNote(welcome) : "";
  if (note) await addConversationNote(conversationId, note);
  const order = await getCarOrder(tenantId, id);
  if (!order) return { ok: false, error: "Unable to save the order" };
  if (order.status === SOLD_STATUS) await markSold(tenantId, conversationId, source.name);
  if (!source.fromSystem) await notifyOrder(tenantId, "order.created", order, source.name);
  return { ok: true, created: true, order, assignment, welcome: welcome?.outcome };
}

export async function deleteCarOrdersOfTenant(tenantId: string) {
  await ensureTable();
  await (await import("./car-order-form")).deleteOrderForm(tenantId);
  await prisma.$executeRaw`DELETE FROM car_orders WHERE tenant_id = ${tenantId}`;
}
