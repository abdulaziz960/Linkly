// Dine-in: the QR on a table opens WhatsApp with "طلب من طاولة 5"; the catalog opens and the order keeps the table.

import { prisma } from "./prisma";
import { ensureCatalogSchema } from "./catalog-schema";

/** The pre-filled message of a table's QR code. */
export const tableMessage = (table: number) => `طلب من طاولة ${table}`;

/** Pure: the table number of such a message, or 0. */
export function parseTableMessage(text: string): number {
  const value = text.trim().replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  const match = value.match(/^طلب من (?:ال)?طاولة\s*(?:رقم\s*)?(\d{1,3})$/);
  return match ? Number(match[1]) : 0;
}

/** A scan counts for three hours: an order the next day is not for that table. */
const VALID_MS = 3 * 3_600_000;

export async function setTableChoice(tenantId: string, conversationId: string, table: number, now = new Date()) {
  await ensureCatalogSchema();
  const stamp = now.toISOString();
  await prisma.$executeRaw`INSERT INTO catalog_table_choice (conversation_id, tenant_id, table_no, created_at) VALUES (${conversationId}, ${tenantId}, ${table}, ${stamp}) ON CONFLICT (conversation_id) DO UPDATE SET table_no = ${table}, created_at = ${stamp}`;
}

export async function getTableChoice(conversationId: string, now = new Date()): Promise<number> {
  await ensureCatalogSchema();
  const since = new Date(now.getTime() - VALID_MS).toISOString();
  const rows = await prisma.$queryRaw<Array<{ table_no: number | bigint }>>`SELECT table_no FROM catalog_table_choice WHERE conversation_id = ${conversationId} AND created_at >= ${since} LIMIT 1`;
  return rows[0] ? Number(rows[0].table_no) : 0;
}

export async function recordOrderTable(orderId: string, conversationId: string) {
  const table = await getTableChoice(conversationId);
  if (!table) return;
  await prisma.$executeRaw`INSERT INTO catalog_order_tables (order_id, table_no) VALUES (${orderId}, ${table}) ON CONFLICT (order_id) DO UPDATE SET table_no = ${table}`;
}

export async function getOrderTables(orderIds: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (!orderIds.length) return result;
  await ensureCatalogSchema();
  const { Prisma } = await import("@prisma/client");
  for (let start = 0; start < orderIds.length; start += 200) {
    const rows = await prisma.$queryRaw<Array<{ order_id: string; table_no: number | bigint }>>`SELECT order_id, table_no FROM catalog_order_tables WHERE order_id IN (${Prisma.join(orderIds.slice(start, start + 200))})`;
    for (const row of rows) result.set(row.order_id, Number(row.table_no));
  }
  return result;
}
