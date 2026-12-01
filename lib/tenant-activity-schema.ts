import { prisma } from "./prisma";

// Additive, idempotent DDL (same pattern as lib/admin-client-groups-schema.ts):
// a NEW table, no ALTER on existing ones. A workspace with no row has no activity and keeps its plan as it is.
// Failures are logged and never block the schema bootstrap.
export const TENANT_ACTIVITY_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS tenant_activity (
    tenant_id TEXT PRIMARY KEY,
    activity TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT ''
  )`
];

export async function ensureTenantActivitySchema() {
  for (const statement of TENANT_ACTIVITY_SCHEMA_STATEMENTS) {
    try {
      await prisma.$executeRawUnsafe(statement);
    } catch (error) {
      console.error("[schema] tenant_activity migration failed", error);
    }
  }
}
