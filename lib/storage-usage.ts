import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { billingTenantFor } from "./workspaces/store";
import { emptyBreakdown, type StorageBreakdown, type StorageKind } from "./storage";

// Files are kept inside the database, as text, so a client's usage is the size of those columns. The size is read without loading the
// files (OCTET_LENGTH on Postgres reads only each value's stored length), and the result is kept for a few hours.

const FRESH_MS = 6 * 60 * 60 * 1000;
const isPostgres = () => (process.env.DATABASE_URL ?? "").startsWith("postgres");

type Source = { kind: StorageKind; table: string; column: string; from?: string; tenant?: string };

export const STORAGE_SOURCES: Source[] = [
  { kind: "chats", table: "messages", column: "t.attachment_url", from: "messages t JOIN conversations c ON c.id = t.conversation_id", tenant: "c.tenant_id" },
  { kind: "campaigns", table: "campaigns", column: "t.header_media_data_url" },
  { kind: "campaigns", table: "campaign_recurrences", column: "t.header_media_data_url" },
  { kind: "campaigns", table: "templates", column: "t.header_media_data_url" },
  { kind: "campaigns", table: "template_carousel_cards", column: "t.image_data_url" },
  { kind: "catalog", table: "products", column: "t.image_url" },
  { kind: "catalog", table: "catalog_product_images", column: "t.data_url" },
  { kind: "catalog", table: "catalog_menu_images", column: "t.data_url" },
  { kind: "automation", table: "automation_media", column: "t.data_url" },
  { kind: "other", table: "support_ticket_messages", column: "t.attachment_url", from: "support_ticket_messages t JOIN support_tickets s ON s.id = t.ticket_id", tenant: "s.tenant_id" },
  { kind: "other", table: "tenant_preferences", column: "t.brand_logo_data_url" }
];

/** A table some features create only when first used is simply empty until then; any other failure is a real one. */
const isMissingTable = (error: unknown) => /no such table|relation "[^"]+" does not exist/i.test(error instanceof Error ? error.message : String(error));

/** Every workspace's files by kind, or one workspace's. A file is stored as base64 text, a third larger than the file itself. */
async function readSources(onlyTenant?: string): Promise<Map<string, StorageBreakdown>> {
  await ensureSchema();
  const length = isPostgres() ? "OCTET_LENGTH" : "LENGTH";
  const result = new Map<string, StorageBreakdown>();
  for (const source of STORAGE_SOURCES) {
    const tenant = source.tenant ?? "t.tenant_id";
    const filter = onlyTenant ? ` AND ${tenant} = ${isPostgres() ? "$1" : "?"}` : "";
    // Only fixed names from the list above go into the text of the query; the workspace id is a parameter.
    const sql = `SELECT ${tenant} AS tenant_id, SUM(${length}(${source.column})) AS bytes FROM ${source.from ?? `${source.table} t`} WHERE ${source.column} <> ''${filter} GROUP BY ${tenant}`;
    let rows: Array<{ tenant_id: string; bytes: bigint | number | null }>;
    try {
      rows = await prisma.$queryRawUnsafe(sql, ...(onlyTenant ? [onlyTenant] : []));
    } catch (error) {
      if (isMissingTable(error)) continue;
      throw error;
    }
    for (const row of rows) {
      const entry = result.get(row.tenant_id) ?? emptyBreakdown();
      entry[source.kind] += Math.round((Number(row.bytes ?? 0) * 3) / 4);
      result.set(row.tenant_id, entry);
    }
  }
  return result;
}

let ready: Promise<void> | null = null;
function ensureTables() {
  ready ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS storage_usage (tenant_id TEXT PRIMARY KEY, breakdown_json TEXT NOT NULL, measured_at TEXT NOT NULL)`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS storage_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  })().catch((error) => { ready = null; throw error; });
  return ready;
}

// The row that remembers when everything was last measured (no workspace has this id).
const ALL = "*";

async function remember(tenantId: string, breakdown: StorageBreakdown, measuredAt: string) {
  await prisma.$executeRaw`INSERT INTO storage_usage (tenant_id, breakdown_json, measured_at) VALUES (${tenantId}, ${JSON.stringify(breakdown)}, ${measuredAt})
    ON CONFLICT(tenant_id) DO UPDATE SET breakdown_json = excluded.breakdown_json, measured_at = excluded.measured_at`;
}

const parse = (text: string): StorageBreakdown => {
  try { return { ...emptyBreakdown(), ...(JSON.parse(text) as Partial<StorageBreakdown>) }; } catch { return emptyBreakdown(); }
};

/** The projects of one company count together, on the account that pays. */
async function byAccount(measured: Map<string, StorageBreakdown>): Promise<Map<string, StorageBreakdown>> {
  const accounts = new Map<string, StorageBreakdown>();
  for (const [tenantId, breakdown] of measured) {
    const account = await billingTenantFor(tenantId);
    const entry = accounts.get(account) ?? emptyBreakdown();
    for (const kind of Object.keys(entry) as StorageKind[]) entry[kind] += breakdown[kind];
    accounts.set(account, entry);
  }
  return accounts;
}

/** Every account's usage for the panel: measured again when older than a few hours, or when asked. */
export async function allStorageUsage(options: { refresh?: boolean } = {}): Promise<{ usage: Map<string, StorageBreakdown>; measuredAt: string }> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ tenant_id: string; breakdown_json: string; measured_at: string }>>`SELECT * FROM storage_usage`;
  const marker = rows.find((row) => row.tenant_id === ALL);
  if (!options.refresh && marker && Date.now() - Date.parse(marker.measured_at) < FRESH_MS) {
    return { usage: new Map(rows.filter((row) => row.tenant_id !== ALL).map((row) => [row.tenant_id, parse(row.breakdown_json)])), measuredAt: marker.measured_at };
  }
  const usage = await byAccount(await readSources());
  const measuredAt = new Date().toISOString();
  await prisma.$executeRaw`DELETE FROM storage_usage`;
  for (const [tenantId, breakdown] of usage) await remember(tenantId, breakdown, measuredAt);
  await remember(ALL, emptyBreakdown(), measuredAt);
  return { usage, measuredAt };
}

/** One account's usage (with its projects) for its own billing page. */
export async function accountStorageUsage(accountId: string): Promise<StorageBreakdown> {
  await ensureTables();
  const row = (await prisma.$queryRaw<Array<{ breakdown_json: string; measured_at: string }>>`SELECT breakdown_json, measured_at FROM storage_usage WHERE tenant_id = ${accountId}`)[0];
  if (row && Date.now() - Date.parse(row.measured_at) < FRESH_MS) return parse(row.breakdown_json);
  const total = emptyBreakdown();
  for (const tenantId of [accountId, ...(await projectsOf(accountId))]) {
    const breakdown = (await readSources(tenantId)).get(tenantId);
    if (breakdown) for (const kind of Object.keys(total) as StorageKind[]) total[kind] += breakdown[kind];
  }
  await remember(accountId, total, new Date().toISOString());
  return total;
}

async function projectsOf(accountId: string): Promise<string[]> {
  try {
    const rows = await prisma.$queryRaw<Array<{ tenant_id: string }>>`SELECT p.tenant_id AS tenant_id FROM workspace_projects p JOIN workspace_groups g ON g.id = p.group_id WHERE g.billing_tenant_id = ${accountId} AND p.tenant_id <> ${accountId}`;
    return rows.map((row) => row.tenant_id);
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

export type StorageCapacities = Record<string, number>;

/** The size in gigabytes set for each package (by its stored name). A package with none shows nothing to its clients. */
export async function getStorageCapacities(): Promise<StorageCapacities> {
  await ensureTables();
  const row = (await prisma.$queryRaw<Array<{ value: string }>>`SELECT value FROM storage_settings WHERE key = 'capacity'`)[0];
  try { return row ? (JSON.parse(row.value) as StorageCapacities) : {}; } catch { return {}; }
}

export async function saveStorageCapacities(input: unknown): Promise<{ ok: true; capacities: StorageCapacities } | { ok: false; error: string }> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "بيانات غير صالحة" };
  const plans = new Set((await prisma.plan.findMany({ select: { name: true } })).map((plan) => plan.name));
  const capacities: StorageCapacities = {};
  for (const [name, value] of Object.entries(input as Record<string, unknown>)) {
    if (!plans.has(name)) return { ok: false, error: `الباقة «${name.slice(0, 60)}» غير موجودة` };
    if (value === "" || value === 0 || value === null) continue;
    const gb = Number(value);
    if (!Number.isFinite(gb) || gb < 0 || gb > 10_000) return { ok: false, error: "المساحة رقم بالجيجا بين 0 و10000" };
    if (gb > 0) capacities[name] = Math.round(gb * 10) / 10;
  }
  await ensureTables();
  await prisma.$executeRaw`INSERT INTO storage_settings (key, value) VALUES ('capacity', ${JSON.stringify(capacities)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
  return { ok: true, capacities };
}

/** The one price of an extra gigabyte, in riyals before tax. Zero: extra storage is not sold. */
export async function getGbPrice(): Promise<number> {
  await ensureTables();
  const row = (await prisma.$queryRaw<Array<{ value: string }>>`SELECT value FROM storage_settings WHERE key = 'gb_price'`)[0];
  const price = Number(row?.value);
  return Number.isFinite(price) && price > 0 ? price : 0;
}

export async function saveGbPrice(input: unknown): Promise<{ ok: true; price: number } | { ok: false; error: string }> {
  const price = input === "" || input === null ? 0 : Number(input);
  if (!Number.isFinite(price) || price < 0 || price > 10_000 || (price > 0 && price < 1)) return { ok: false, error: "سعر الجيجا بين 1 و10000 ريال، أو اتركه فارغًا لإيقاف البيع" };
  const rounded = Math.round(price * 100) / 100;
  await ensureTables();
  await prisma.$executeRaw`INSERT INTO storage_settings (key, value) VALUES ('gb_price', ${String(rounded)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
  return { ok: true, price: rounded };
}
