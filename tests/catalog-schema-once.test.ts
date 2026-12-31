import { expect, it, vi } from "vitest";

const run = vi.hoisted(() => vi.fn(async () => 0));
vi.mock("../lib/prisma", () => ({ prisma: { $executeRawUnsafe: run } }));

it("prepares the catalog tables once per process, and again only after a failure", async () => {
  const { CATALOG_SCHEMA_STATEMENTS, ensureCatalogSchema } = await import("../lib/catalog-schema");
  run.mockRejectedValueOnce(new Error("database is starting"));
  await expect(ensureCatalogSchema()).rejects.toThrow("database is starting");
  run.mockClear();
  await Promise.all([ensureCatalogSchema(), ensureCatalogSchema()]);
  await ensureCatalogSchema();
  expect(run).toHaveBeenCalledTimes(CATALOG_SCHEMA_STATEMENTS.length);
});
