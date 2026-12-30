import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-campaign-recurrence-claim.db");
const tenantId = "tenant-campaign-recurrence-claim";

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  await (await import("../lib/database")).ensureSchema();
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

it("creates one campaign when two runs find the same recurring campaign due", async () => {
  const { prisma } = await import("../lib/prisma");
  const { activateDueRecurringCampaigns } = await import("../lib/campaign-engine");
  const at = new Date(Date.now() - 60_000).toISOString();
  await prisma.campaignRecurrence.create({ data: { id: "rec", tenantId, name: "أسبوعية", templateName: "t", language: "ar", headerMediaDataUrl: "", recipientsJson: JSON.stringify([{ phone: "966500000001", variables: [] }]), intervalDays: 7, nextRunAt: at, endAt: "", occurrences: 1, status: "نشطة", createdAt: at, updatedAt: at } });

  // Both read the due row before either writes.
  const read = prisma.campaignRecurrence.findMany.bind(prisma.campaignRecurrence);
  let release = () => {};
  const bothRead = new Promise<void>((resolve) => { let count = 0; release = () => { if (++count === 2) resolve(); }; });
  vi.spyOn(prisma.campaignRecurrence, "findMany").mockImplementation((async (args: never) => { const rows = await read(args); release(); await bothRead; return rows; }) as never);
  await Promise.all([activateDueRecurringCampaigns(tenantId), activateDueRecurringCampaigns(tenantId)]);

  expect(await prisma.campaign.count({ where: { tenantId } })).toBe(1);
  expect((await prisma.campaignRecurrence.findUnique({ where: { id: "rec" } }))?.occurrences).toBe(2);
});
