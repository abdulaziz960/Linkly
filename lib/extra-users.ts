import { cyclePriceFor, priceForCycle, type BillingCycle } from "./billing-pricing";
import { getExtraPrices } from "./extras-price-store";
import { prisma } from "./prisma";
import { extraStorageCharge, refreshOpenCheckouts } from "./storage-addon";
import { extraProjectsCharge } from "./workspaces/addons";
import { billingTenantFor } from "./workspaces/store";

/**
 * Users added beyond the plan's limit, by the platform team only (admin panel). They can be used at once and nothing is charged for
 * the period already paid: their monthly price joins the next payment of the subscription and every one after it.
 * The plan's own limit stays in subscriptions.employee_limit, so changing plan never loses or gives away paid users.
 */
let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS extra_user_addons (tenant_id TEXT PRIMARY KEY, extra_users INTEGER NOT NULL DEFAULT 0, unit_price INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL)`)
    .then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

export type ExtraUsers = { count: number; /** Riyals a month for each one, before tax. */ unitPrice: number };
type Row = { tenant_id: string; extra_users: number | bigint; unit_price: number | bigint };
const toExtraUsers = (row: Row): ExtraUsers => ({ count: Number(row.extra_users), unitPrice: Number(row.unit_price) });

/** What is set for this account, or null when the platform team never set anything. */
export async function findExtraUsers(tenantId: string): Promise<ExtraUsers | null> {
  const accountId = await billingTenantFor(tenantId);
  await ensureTable();
  const rows = await prisma.$queryRaw<Row[]>`SELECT tenant_id, extra_users, unit_price FROM extra_user_addons WHERE tenant_id = ${accountId}`;
  return rows[0] ? toExtraUsers(rows[0]) : null;
}

export async function getExtraUsers(tenantId: string): Promise<ExtraUsers> {
  return (await findExtraUsers(tenantId)) ?? { count: 0, unitPrice: (await getExtraPrices()).user };
}

export async function allExtraUsers(): Promise<Map<string, ExtraUsers>> {
  await ensureTable();
  const rows = await prisma.$queryRaw<Row[]>`SELECT tenant_id, extra_users, unit_price FROM extra_user_addons WHERE extra_users > 0`;
  return new Map(rows.map((row) => [row.tenant_id, toExtraUsers(row)]));
}

/** A checkout the owner already opened carries the old total, so it is closed and the next one is worked out again. */
export async function setExtraUsers(tenantId: string, { count, unitPrice }: ExtraUsers, updatedBy: string): Promise<void> {
  const accountId = await billingTenantFor(tenantId);
  await ensureTable();
  const now = new Date().toISOString();
  await prisma.$executeRaw`INSERT INTO extra_user_addons (tenant_id, extra_users, unit_price, updated_by, updated_at) VALUES (${accountId}, ${count}, ${unitPrice}, ${updatedBy}, ${now})
    ON CONFLICT (tenant_id) DO UPDATE SET extra_users = excluded.extra_users, unit_price = excluded.unit_price, updated_by = excluded.updated_by, updated_at = excluded.updated_at`;
  await refreshOpenCheckouts(accountId, "تغير عدد المستخدمين الإضافيين أو سعرهم");
}

export async function deleteExtraUsers(tenantId: string): Promise<void> {
  await ensureTable();
  await prisma.$executeRaw`DELETE FROM extra_user_addons WHERE tenant_id = ${tenantId}`;
}

/** What the extra users add to ONE payment of the subscription, in riyals before tax, with the same cycle discount as the plan. */
export async function extraUsersCharge(tenantId: string, billingCycle: BillingCycle): Promise<number> {
  const { count, unitPrice } = await getExtraUsers(tenantId);
  return priceForCycle(count * unitPrice, billingCycle);
}

/**
 * The price of one payment of an account's subscription, before tax: the plan (or the price agreed with the client) and everything
 * rented on top of it. Checkout, automatic renewal and the amounts shown before paying all come from here.
 */
export async function subscriptionPrice(tenantId: string, subscription: Parameters<typeof cyclePriceFor>[0], plan: { name: string; monthlyPrice: number }, billingCycle: BillingCycle): Promise<number> {
  return cyclePriceFor(subscription, plan, billingCycle)
    + await extraProjectsCharge(tenantId, billingCycle)
    + await extraStorageCharge(tenantId, billingCycle, plan.name)
    + await extraUsersCharge(tenantId, billingCycle);
}
