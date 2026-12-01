import { prisma } from "./prisma";

// Additive, idempotent DDL (same pattern as lib/admin-hidden-clients-schema.ts):
// a NEW table, no ALTER on existing ones. A client with no row is unclassified.
// Failures are logged and never block the schema bootstrap.
export const ADMIN_CLIENT_GROUPS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS admin_client_groups (
    tenant_id TEXT PRIMARY KEY,
    client_group TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT ''
  )`
];

export async function ensureAdminClientGroupsSchema() {
  for (const statement of ADMIN_CLIENT_GROUPS_SCHEMA_STATEMENTS) {
    try {
      await prisma.$executeRawUnsafe(statement);
    } catch (error) {
      console.error("[schema] admin_client_groups migration failed", error);
    }
  }
}
