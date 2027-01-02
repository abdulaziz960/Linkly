import { randomUUID } from "crypto";
import type { Prisma } from "@prisma/client";
import { CYCLE_MONTHS, isBillingCycle, type BillingCycle } from "./billing-pricing";
import { chargeHalalas } from "./charge-amount";
import { buildPaymentMetadata } from "./moyasar";
import { isStoragePaymentId, PAYMENT_GATEWAY, PAYMENT_STATUS, STORAGE_PAYMENT_PREFIX } from "./payment-status";
import { prisma } from "./prisma";
import { releasePromoCodeUsage } from "./promo-codes";
import { MAX_EXTRA_GB, proratedStorageSar, storageOrderOf } from "./storage";
import { getGbPrice, getStorageCapacities } from "./storage-usage";
import { billingTenantFor } from "./workspaces/store";

/**
 * Extra storage is rented by the month. Buying it charges the rest of the paid period now; after that its monthly price is part of
 * every payment of the subscription. Cancelling stops the charge, and the space stays until the period already paid ends.
 */
type Row = { tenant_id: string; gb: number | bigint; monthly_halalas: number | bigint; ending_gb: number | bigint; ending_monthly_halalas: number | bigint; ending_at: string };

export type StorageAddon = {
  /** Billed on every renewal. */
  gb: number;
  monthlySar: number;
  /** Cancelled, still usable until endingAt. */
  endingGb: number;
  endingAt: string;
  /** What the account has today. */
  entitledGb: number;
};

let ready: Promise<void> | null = null;
export function ensureStorageAddonTable() {
  ready ??= prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS storage_addons (tenant_id TEXT PRIMARY KEY, gb INTEGER NOT NULL DEFAULT 0, monthly_halalas INTEGER NOT NULL DEFAULT 0, ending_gb INTEGER NOT NULL DEFAULT 0, ending_monthly_halalas INTEGER NOT NULL DEFAULT 0, ending_at TEXT NOT NULL DEFAULT '')`)
    .then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

const today = (now: Date) => now.toISOString().slice(0, 10);
const stillRunning = (endingAt: string, now: Date) => endingAt.slice(0, 10) > today(now);

function toAddon(row: Row | undefined, now: Date): StorageAddon {
  const gb = Number(row?.gb ?? 0);
  const endingGb = row && stillRunning(row.ending_at, now) ? Number(row.ending_gb) : 0;
  return { gb, monthlySar: Number(row?.monthly_halalas ?? 0) / 100, endingGb, endingAt: endingGb ? row!.ending_at : "", entitledGb: gb + endingGb };
}

async function readRow(accountId: string): Promise<Row | undefined> {
  await ensureStorageAddonTable();
  return (await prisma.$queryRaw<Row[]>`SELECT * FROM storage_addons WHERE tenant_id = ${accountId}`)[0];
}

export async function getStorageAddon(accountId: string, now = new Date()): Promise<StorageAddon> {
  return toAddon(await readRow(accountId), now);
}

export async function allStorageAddons(now = new Date()): Promise<Map<string, StorageAddon>> {
  await ensureStorageAddonTable();
  const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM storage_addons`;
  return new Map(rows.map((row) => [row.tenant_id, toAddon(row, now)]));
}

/**
 * What extra storage adds to ONE payment of the account's subscription, in riyals before tax. Nothing for a package without a
 * storage size: there is no limit there for the extra space to raise.
 */
export async function extraStorageCharge(tenantId: string, billingCycle: BillingCycle, planName: string): Promise<number> {
  const addon = await getStorageAddon(await billingTenantFor(tenantId));
  if (!addon.gb || !(await getStorageCapacities())[planName]) return 0;
  return Math.round(addon.monthlySar * CYCLE_MONTHS[billingCycle] * 100) / 100;
}

export type StorageSale = { gbPrice: number; renewalAt: string; billingCycle: BillingCycle };

/** Whether this account can add storage now, and at what terms: a paid, running subscription to a package with a size, and a price set. */
export async function storageSale(accountId: string, now = new Date()): Promise<StorageSale | null> {
  const [subscription, gbPrice, capacities] = await Promise.all([prisma.subscription.findUnique({ where: { tenantId: accountId } }), getGbPrice(), getStorageCapacities()]);
  if (!gbPrice || !subscription || subscription.status !== "نشط" || !capacities[subscription.plan] || !stillRunning(subscription.renewalAt, now)) return null;
  return { gbPrice, renewalAt: subscription.renewalAt, billingCycle: isBillingCycle(subscription.billingCycle) ? subscription.billingCycle : "شهري" };
}

/** The first payment of new storage: its share of the days left in the paid period. The browser only says how many gigabytes. */
export async function createStoragePayment(accountId: string, companyName: string, input: unknown, now = new Date()): Promise<{ ok: true; paymentId: string } | { ok: false; error: string }> {
  const gb = Number(input);
  if (!Number.isInteger(gb) || gb < 1 || gb > MAX_EXTRA_GB) return { ok: false, error: `اختر عدد جيجا صحيحًا بين 1 و${MAX_EXTRA_GB}` };
  const sale = await storageSale(accountId, now);
  if (!sale) return { ok: false, error: "شراء المساحة متاح لاشتراك مدفوع وسارٍ" };
  if ((await getStorageAddon(accountId, now)).gb + gb > MAX_EXTRA_GB) return { ok: false, error: `أقصى مساحة إضافية ${MAX_EXTRA_GB} جيجا` };
  const monthly = Math.round(sale.gbPrice * gb * 100) / 100;
  const amount = proratedStorageSar(monthly, sale.renewalAt, now);
  const paymentId = `${STORAGE_PAYMENT_PREFIX}${randomUUID()}`;
  const metadata = {
    ...buildPaymentMetadata({ kind: "campaign_topup", tenantId: accountId, paymentId, initiatedBy: "owner", companyName, gateway: PAYMENT_GATEWAY.moyasar }),
    product: "Linkly Extra Storage",
    storage_gb: String(gb),
    storage_monthly_halalas: String(Math.round(monthly * 100))
  };
  await prisma.campaignPayment.create({
    data: {
      id: paymentId, tenantId: accountId, messages: 0, amount, amountHalalas: await chargeHalalas(accountId, amount),
      status: PAYMENT_STATUS.pending, createdAt: now.toISOString(), gateway: PAYMENT_GATEWAY.moyasar,
      gatewayStatus: "initiated", initiatedBy: "owner", metadataJson: JSON.stringify(metadata)
    }
  });
  return { ok: true, paymentId };
}

export async function findStoragePayment(accountId: string, paymentId: string) {
  if (!isStoragePaymentId(paymentId)) return null;
  return prisma.campaignPayment.findFirst({ where: { id: paymentId, tenantId: accountId } });
}

/** Run inside the transaction that claims the paid row, so one payment adds its space once. */
export async function activateStorage(tx: Prisma.TransactionClient, accountId: string, metadataJson: string) {
  const { gb, monthlyHalalas } = storageOrderOf(metadataJson);
  if (!gb) return;
  await tx.$executeRaw`INSERT INTO storage_addons (tenant_id, gb, monthly_halalas) VALUES (${accountId}, ${gb}, ${monthlyHalalas})
    ON CONFLICT(tenant_id) DO UPDATE SET gb = storage_addons.gb + excluded.gb, monthly_halalas = storage_addons.monthly_halalas + excluded.monthly_halalas`;
}

/** A refunded storage payment takes its space and its monthly price back. */
export async function removeStorage(accountId: string, metadataJson: string) {
  const { gb, monthlyHalalas } = storageOrderOf(metadataJson);
  const row = await readRow(accountId);
  if (!row || !gb) return;
  await prisma.$executeRaw`UPDATE storage_addons SET gb = ${Math.max(0, Number(row.gb) - gb)}, monthly_halalas = ${Math.max(0, Number(row.monthly_halalas) - monthlyHalalas)} WHERE tenant_id = ${accountId}`;
  await refreshOpenCheckouts(accountId);
}

/** A subscription checkout opened before the storage (or another extra) changed carries the old total: it is closed, so the next one is worked out again. */
export async function refreshOpenCheckouts(accountId: string, reason = "تغيرت المساحة الإضافية") {
  const open = await prisma.subscriptionPayment.findMany({ where: { tenantId: accountId, status: PAYMENT_STATUS.pending, initiatedBy: "owner" }, select: { id: true } });
  if (!open.length) return;
  await prisma.subscriptionPayment.updateMany({ where: { id: { in: open.map((row) => row.id) }, status: PAYMENT_STATUS.pending }, data: { status: PAYMENT_STATUS.expired, failedAt: new Date().toISOString(), failureReason: reason } });
  for (const row of open) await releasePromoCodeUsage(row.id, "expired");
}

/** Stops billing all extra storage; it stays usable until the paid period ends. */
export async function cancelStorage(accountId: string, now = new Date()): Promise<StorageAddon | null> {
  const row = await readRow(accountId);
  if (!row || !Number(row.gb)) return null;
  const subscription = await prisma.subscription.findUnique({ where: { tenantId: accountId } });
  const until = subscription && stillRunning(subscription.renewalAt, now) ? subscription.renewalAt : "";
  const carried = stillRunning(row.ending_at, now);
  const endingGb = until ? Number(row.gb) + (carried ? Number(row.ending_gb) : 0) : 0;
  const endingMonthly = until ? Number(row.monthly_halalas) + (carried ? Number(row.ending_monthly_halalas) : 0) : 0;
  await prisma.$executeRaw`UPDATE storage_addons SET gb = 0, monthly_halalas = 0, ending_gb = ${endingGb}, ending_monthly_halalas = ${endingMonthly}, ending_at = ${until} WHERE tenant_id = ${accountId}`;
  await refreshOpenCheckouts(accountId);
  return getStorageAddon(accountId, now);
}

/** Takes a cancellation back while the period it was cancelled in is still the paid one, so nothing is charged twice or given free. */
export async function resumeStorage(accountId: string, now = new Date()): Promise<StorageAddon | null> {
  const row = await readRow(accountId);
  if (!row || !Number(row.ending_gb) || !stillRunning(row.ending_at, now)) return null;
  const subscription = await prisma.subscription.findUnique({ where: { tenantId: accountId } });
  if (subscription?.renewalAt !== row.ending_at) return null;
  await prisma.$executeRaw`UPDATE storage_addons SET gb = ${Number(row.gb) + Number(row.ending_gb)}, monthly_halalas = ${Number(row.monthly_halalas) + Number(row.ending_monthly_halalas)}, ending_gb = 0, ending_monthly_halalas = 0, ending_at = '' WHERE tenant_id = ${accountId}`;
  await refreshOpenCheckouts(accountId);
  return getStorageAddon(accountId, now);
}
