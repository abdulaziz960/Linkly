// A car showroom's ready-made order form: a public page of its own (app/order/[code]) whose link goes on the
// showroom's website, ads or a QR code. In every package; how many cars it lists grows with it (lib/business-activity.ts).

import { AWAITING_PAYMENT_STATUS } from "./subscription-access";
import { randomBytes } from "crypto";
import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { getTenantActivity } from "./tenant-activity";
import { getTenantGrants } from "./plan-grants";
import { getTenantSubscriptionRow } from "./tenant-subscription-row";
import { MAX_CAR_ITEMS, carNames, cleanCarItems, type CarItem } from "./car-catalog";
import { planLimit } from "./plan-access";

export type OrderForm = { code: string; enabled: boolean; cars: CarItem[] };

let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= (async () => {
    await ensureSchema();
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS car_order_forms (
      tenant_id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      cars TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS car_order_forms_code ON car_order_forms (code)`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

type Row = { tenant_id: string; code: string; enabled: number; cars: string };

function parseCars(value: string): CarItem[] {
  try {
    return cleanCarItems(JSON.parse(value || "[]"));
  } catch {
    return [];
  }
}

const toForm = (row: Row): OrderForm => ({ code: row.code, enabled: Number(row.enabled) === 1, cars: parseCars(row.cars) });

/** The most cars this workspace's form may list (null: no cap of its own). A car counts once, whatever its trims. */
export async function formCarLimit(tenantId: string): Promise<number | null> {
  const subscription = await getTenantSubscriptionRow(tenantId);
  return planLimit(subscription?.plan, "cars", await getTenantGrants(tenantId));
}

export async function countFormCars(tenantId: string): Promise<number> {
  return carNames((await getOrderForm(tenantId))?.cars ?? []).length;
}

export async function getOrderForm(tenantId: string): Promise<OrderForm | null> {
  await ensureTable();
  const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM car_order_forms WHERE tenant_id = ${tenantId} LIMIT 1`;
  return rows[0] ? toForm(rows[0]) : null;
}

/** Saves the showroom's settings. The link's code is made on the first save and never changes. */
export async function saveOrderForm(tenantId: string, input: { enabled: boolean; cars: CarItem[] }): Promise<OrderForm> {
  await ensureTable();
  const now = new Date().toISOString();
  const code = randomBytes(9).toString("hex");
  const cars = JSON.stringify(input.cars);
  await prisma.$executeRaw`INSERT INTO car_order_forms (tenant_id, code, enabled, cars, updated_at) VALUES (${tenantId}, ${code}, ${input.enabled ? 1 : 0}, ${cars}, ${now})
    ON CONFLICT (tenant_id) DO UPDATE SET enabled = ${input.enabled ? 1 : 0}, cars = ${cars}, updated_at = ${now}`;
  return (await getOrderForm(tenantId))!;
}

/** The form a visitor may fill: switched on, its showroom's package includes it and its subscription is not stopped. */
export async function findOpenForm(code: string): Promise<(OrderForm & { tenantId: string; showroom: string }) | null> {
  if (!/^[a-f0-9]{18}$/.test(code)) return null;
  await ensureTable();
  const rows = await prisma.$queryRaw<Row[]>`SELECT * FROM car_order_forms WHERE code = ${code} AND enabled = 1 LIMIT 1`;
  const row = rows[0];
  if (!row || (await getTenantActivity(row.tenant_id)) !== "cars") return null;
  const subscription = await getTenantSubscriptionRow(row.tenant_id);
  if (!subscription || subscription.status === "متوقف" || subscription.status === AWAITING_PAYMENT_STATUS) return null;
  const company = await prisma.subscription.findUnique({ where: { tenantId: row.tenant_id }, select: { companyName: true } });
  const form = toForm(row);
  // After a move to a smaller package the form lists the first cars the package allows, until the showroom trims it.
  const limit = await formCarLimit(row.tenant_id);
  const listed = new Set(carNames(form.cars).slice(0, limit ?? MAX_CAR_ITEMS));
  return { ...form, cars: form.cars.filter((item) => listed.has(item.name)), tenantId: row.tenant_id, showroom: company?.companyName ?? "" };
}

export async function deleteOrderForm(tenantId: string) {
  await ensureTable();
  await prisma.$executeRaw`DELETE FROM car_order_forms WHERE tenant_id = ${tenantId}`;
}
