// Payments that are not real money (a demo store's Salla subscription, a trial run): the platform team marks them, and
// every admin total leaves them out. The payment row itself, and what the client got for it, stay as they are.

import { prisma } from "./prisma";
import { PAYMENT_STATUS } from "./payment-status";

/** How a marked payment shows in the admin panel; no total counts it, since totals take completed payments only. */
export const TEST_PAYMENT_LABEL = "تجريبية";

let ready: Promise<unknown> | null = null;
function ensureTable() {
  ready ??= prisma.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS payment_test_marks (payment_id TEXT PRIMARY KEY, marked_by TEXT NOT NULL, marked_at TEXT NOT NULL)").catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

export async function getTestPaymentIds(): Promise<Set<string>> {
  await ensureTable();
  const rows = await prisma.$queryRaw<Array<{ payment_id: string }>>`SELECT payment_id FROM payment_test_marks`;
  return new Set(rows.map((row) => row.payment_id));
}

/** Only a completed payment can be marked. False when there is no such payment. */
export async function setTestPayment(paymentId: string, test: boolean, adminName: string): Promise<boolean> {
  await ensureTable();
  const where = { id: paymentId, status: PAYMENT_STATUS.completed };
  const found = (await prisma.subscriptionPayment.findFirst({ where, select: { id: true } })) ?? (await prisma.campaignPayment.findFirst({ where, select: { id: true } }));
  if (!found) return false;
  if (test) await prisma.$executeRaw`INSERT INTO payment_test_marks (payment_id, marked_by, marked_at) VALUES (${paymentId}, ${adminName}, ${new Date().toISOString()}) ON CONFLICT (payment_id) DO NOTHING`;
  else await prisma.$executeRaw`DELETE FROM payment_test_marks WHERE payment_id = ${paymentId}`;
  return true;
}
