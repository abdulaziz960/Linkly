import { prisma } from "./prisma";
import { ensureSchema } from "./database";

let tables: Promise<void> | null = null;

/** The meetings tables. Additive and idempotent; created at runtime because production runs no migrations at deploy. */
export async function ensureMeetingTables() {
  tables ??= (async () => {
    await ensureSchema();
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS meeting_settings (
      id TEXT PRIMARY KEY,
      settings TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS meeting_bookings (
      id TEXT PRIMARY KEY,
      meet_date TEXT NOT NULL,
      meet_time TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      company TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      lang TEXT NOT NULL DEFAULT 'ar',
      link TEXT NOT NULL DEFAULT '',
      event_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'booked',
      created_at TEXT NOT NULL
    )`);
    // Whatever else happens, one time is never sold twice.
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS meeting_bookings_slot ON meeting_bookings (meet_date, meet_time) WHERE status <> 'cancelled'`);
  })().catch((error) => {
    tables = null;
    throw error;
  });
  await tables;
}
