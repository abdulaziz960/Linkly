import { existsSync, readFileSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-campaign-recipient-indexes.db");

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

// Production skips migrations and builds these at start-up, so a name or column that differs would build the index twice.
it("builds the same campaign recipient indexes at start-up as the migration does", async () => {
  const { prisma } = await import("../lib/prisma");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();

  const migration = readFileSync("prisma/migrations/20261231120000_campaign_recipient_receipt_indexes/migration.sql", "utf8");
  const indexes = [...migration.matchAll(/CREATE INDEX IF NOT EXISTS "(\w+)" ON "campaign_recipients"\(([^)]+)\)/g)];
  expect(indexes).toHaveLength(2);
  for (const [, name, columns] of indexes) {
    const built = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA index_info(${name})`);
    expect(built.map((column) => column.name)).toEqual(columns!.replaceAll('"', "").split(", "));
  }
});
