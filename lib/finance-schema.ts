import { prisma } from "./prisma";

// Additive, idempotent DDL (same pattern as lib/admin-hidden-clients-schema.ts): NEW tables, no ALTER on existing ones.
// Failures are logged and never block the schema bootstrap.
export const FINANCE_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS finance_expenses (
    id TEXT PRIMARY KEY,
    month TEXT NOT NULL,
    vendor TEXT NOT NULL,
    usage TEXT NOT NULL DEFAULT '',
    amount_halalas INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS finance_expenses_month_idx ON finance_expenses (month)`,
  `CREATE TABLE IF NOT EXISTS finance_payment_notes (
    payment_id TEXT PRIMARY KEY,
    note TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS finance_month_notes (
    month TEXT PRIMARY KEY,
    note TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT ''
  )`
];

export async function ensureFinanceSchema() {
  for (const statement of FINANCE_SCHEMA_STATEMENTS) {
    try {
      await prisma.$executeRawUnsafe(statement);
    } catch (error) {
      console.error("[schema] finance tables migration failed", error);
    }
  }
}
