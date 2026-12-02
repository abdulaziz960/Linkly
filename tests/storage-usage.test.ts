import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-storage-usage.db");

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

describe("storage per client", () => {
  it("shows the file's own size, in readable units, against the package's size", async () => {
    const { formatBytes, storageMeter, GB } = await import("../lib/storage");
    expect(formatBytes(0)).toBe("0 ميجا");
    expect(formatBytes(2.8 * GB)).toBe("2.8 جيجا");
    expect(formatBytes(512 * 1024, "en")).toBe("512 KB");
    expect(storageMeter(2.8 * GB, 15)).toEqual({ percent: 19, level: "ok" });
    expect(storageMeter(12 * GB, 15)?.level).toBe("near");
    expect(storageMeter(16 * GB, 15)?.level).toBe("over");
    expect(storageMeter(GB, 0)).toBeNull();
  });

  it("every place it reads from exists with those columns", async () => {
    const { prisma } = await import("../lib/prisma");
    const { STORAGE_SOURCES } = await import("../lib/storage-usage");
    await (await import("../lib/catalog-schema")).ensureCatalogSchema();
    await (await import("../lib/automation-media")).saveAutomationMedia("t-a", { name: "x", dataUrl: `data:image/png;base64,${"A".repeat(4000)}` });
    await (await import("../lib/template-carousel")).ensureCarouselTable();
    await (await import("../lib/storage-usage")).allStorageUsage({ refresh: true });
    for (const source of STORAGE_SOURCES) {
      const tenant = source.tenant ?? "t.tenant_id";
      await expect(prisma.$queryRawUnsafe(`SELECT ${tenant}, ${source.column} FROM ${source.from ?? `${source.table} t`} LIMIT 1`), source.table).resolves.toBeDefined();
    }
  });

  it("adds a client's files by kind, keeps clients apart, and remembers the result until asked again", async () => {
    const { prisma } = await import("../lib/prisma");
    const { allStorageUsage, accountStorageUsage } = await import("../lib/storage-usage");
    const now = new Date().toISOString();
    const file = (chars: number) => `data:image/png;base64,${"A".repeat(chars)}`;
    await prisma.customer.create({ data: { id: "cu-a", name: "x", phone: "966500000001", initial: "x", tenantId: "t-a" } as never });
    await prisma.conversation.create({ data: { id: "c-a", tenantId: "t-a", customerId: "cu-a", status: "open", lastMessage: "", assignee: "", lastActivityAt: now } as never });
    await prisma.message.create({ data: { id: "m-a", conversationId: "c-a", text: "", direction: "in", time: now, createdAt: now, attachmentUrl: file(40_000) } as never });

    const first = await allStorageUsage({ refresh: true });
    const size = (chars: number) => Math.round((file(chars).length * 3) / 4);
    expect(first.usage.get("t-a")).toEqual({ chats: size(40_000), campaigns: 0, catalog: 0, automation: size(4000), other: 0 });
    expect(first.usage.get("t-b")).toBeUndefined();

    await prisma.message.create({ data: { id: "m-a2", conversationId: "c-a", text: "", direction: "in", time: now, createdAt: now, attachmentUrl: file(8000) } as never });
    expect((await allStorageUsage()).usage.get("t-a")!.chats).toBe(size(40_000));
    expect((await allStorageUsage({ refresh: true })).usage.get("t-a")!.chats).toBe(Math.round(((file(40_000).length + file(8000).length) * 3) / 4));
    expect((await accountStorageUsage("t-b")).chats).toBe(0);
  });

  it("keeps a size only for packages that exist", async () => {
    const { prisma } = await import("../lib/prisma");
    const { saveStorageCapacities, getStorageCapacities } = await import("../lib/storage-usage");
    const plan = (await prisma.plan.findFirst())!;
    expect((await saveStorageCapacities({ "لا توجد": 5 })).ok).toBe(false);
    expect((await saveStorageCapacities({ [plan.name]: -1 })).ok).toBe(false);
    expect((await saveStorageCapacities({ [plan.name]: "15" })).ok).toBe(true);
    expect(await getStorageCapacities()).toEqual({ [plan.name]: 15 });
    await saveStorageCapacities({ [plan.name]: "" });
    expect(await getStorageCapacities()).toEqual({});
  });
});
