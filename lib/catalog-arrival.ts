// Curbside pickup: the customer taps "أنا وصلت" when parked outside; the order is flagged and the team is alerted.

import { prisma } from "./prisma";
import { ensureCatalogSchema } from "./catalog-schema";
import { getOrderPickup } from "./catalog-pickup";
import { formatMessageTime } from "./time";

export const ARRIVED_ID = "car_arrived";
export const ARRIVED_LABEL = "أنا وصلت 🚗";

/** Pure: the button tap, or the same words typed. */
export function isArrivalMessage(replyId: string | undefined, text: string | undefined): boolean {
  if (replyId) return replyId === ARRIVED_ID;
  return /^(?:(?:أنا|انا)\s+)?وصلت[\s!.🚗]*$/u.test((text ?? "").trim());
}

/** An order can be "arrived at" for 12 hours; another alert for it goes only after 3 minutes. */
const VALID_MS = 12 * 3_600_000;
const AGAIN_MS = 3 * 60_000;

/**
 * Flags the conversation's latest curbside order. Returns the line to answer the customer with,
 * or "" when there is no such order (the message then goes on to the bot as usual).
 */
export async function recordArrival(tenantId: string, conversationId: string, now = new Date()): Promise<string> {
  await ensureCatalogSchema();
  const orders = await prisma.catalogOrder.findMany({
    where: { tenantId, conversationId, status: { in: ["new", "paid"] }, createdAt: { gte: new Date(now.getTime() - VALID_MS).toISOString() } },
    orderBy: { createdAt: "desc" },
    take: 5
  });
  const pickups = await getOrderPickup(orders.map((order) => order.id));
  const order = orders.find((candidate) => pickups.get(candidate.id)?.kind === "car");
  if (!order) return "";

  const stamp = now.toISOString();
  const before = new Date(now.getTime() - AGAIN_MS).toISOString();
  const changed = await prisma.$executeRaw`INSERT INTO catalog_order_arrivals (order_id, tenant_id, arrived_at) VALUES (${order.id}, ${tenantId}, ${stamp}) ON CONFLICT (order_id) DO UPDATE SET arrived_at = ${stamp} WHERE catalog_order_arrivals.arrived_at < ${before}`;
  if (!Number(changed)) return "تنبيهك واصل للموظف، لحظات ويطلع لك.";

  const pickup = pickups.get(order.id)!;
  const car = `لوحة ${pickup.plate}${pickup.carDetails ? ` (${pickup.carDetails})` : ""}`;
  await prisma.conversation.updateMany({ where: { id: conversationId, tenantId, status: "closed" }, data: { status: "unassigned", assignee: "بدون موظف" } });
  await prisma.conversation.updateMany({ where: { id: conversationId, tenantId }, data: { lastActivityAt: stamp } });
  await prisma.message.create({
    data: { id: `sys-arrived-${order.id}-${now.getTime()}`, conversationId, direction: "note", text: `🚗 العميل وصل وينتظر في سيارته — ${car}`, time: formatMessageTime(now), createdAt: stamp, author: "", sourceType: "catalog_order" }
  });
  const { notifyTenant } = await import("./push-notifications");
  await notifyTenant(tenantId, { title: "🚗 العميل وصل", body: `${order.customerName || order.customerPhone} ينتظر — ${car}`, url: "/dashboard?view=catalog", tag: `arrived-${order.id}` }).catch(() => null);
  return "وصلنا تنبيهك ✅ الموظف بيطلع لك بطلبك الحين.";
}

export async function getOrderArrivals(orderIds: string[]): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!orderIds.length) return result;
  await ensureCatalogSchema();
  const { Prisma } = await import("@prisma/client");
  for (let start = 0; start < orderIds.length; start += 200) {
    const rows = await prisma.$queryRaw<Array<{ order_id: string; arrived_at: string }>>`SELECT order_id, arrived_at FROM catalog_order_arrivals WHERE order_id IN (${Prisma.join(orderIds.slice(start, start + 200))})`;
    for (const row of rows) result.set(row.order_id, row.arrived_at);
  }
  return result;
}
