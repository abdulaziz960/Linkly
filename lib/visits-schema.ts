import { prisma } from "./prisma";

// Additive, idempotent DDL (same pattern as lib/admin-client-groups-schema.ts): two NEW tables, no ALTER on existing
// ones. No address, name or cookie is stored: "visitor" is a code that changes every day (see lib/visit-store.ts).
export const VISITS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS site_visits (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    day TEXT NOT NULL,
    hour INTEGER NOT NULL,
    visitor TEXT NOT NULL,
    entry INTEGER NOT NULL DEFAULT 0,
    path TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    device TEXT NOT NULL DEFAULT '',
    browser TEXT NOT NULL DEFAULT '',
    os TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS site_visits_at_idx ON site_visits (at)`,
  `CREATE INDEX IF NOT EXISTS site_visits_visitor_at_idx ON site_visits (visitor, at)`,
  `CREATE TABLE IF NOT EXISTS site_visit_salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL)`
];

export async function ensureVisitsSchema() {
  for (const statement of VISITS_SCHEMA_STATEMENTS) {
    try {
      await prisma.$executeRawUnsafe(statement);
    } catch (error) {
      console.error("[schema] site_visits migration failed", error);
    }
  }
}
