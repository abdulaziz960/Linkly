import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const testDbPath = join(process.cwd(), "tests", ".tmp-customer-merge.db");
const tenantId = "tenant-customer-merge";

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

vi.mock("../lib/auth", () => ({ getCurrentUser: vi.fn(async () => ({ id: "u", role: "مالك الحساب", email: "o@x.test", tenantId })) }));
vi.mock("../lib/permissions-server", () => ({ userHasViewPermission: vi.fn(async () => true) }));

async function merge(target: string, source: string) {
  const { POST } = await import("../app/api/customers/[id]/merge/route");
  return (await POST(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify({ sourceId: source }) }), { params: Promise.resolve({ id: target }) })).status;
}

describe("merging duplicate customers", () => {
  it("never moves a conversation to a customer whose replies go elsewhere", async () => {
    const { prisma } = await import("../lib/prisma");
    const customers = { main: "966501234567", local: "050 123 4567", other: "966507654321", instagram: "17841400000000001", empty: "966509999999" };
    for (const [id, phone] of Object.entries(customers)) await prisma.customer.create({ data: { id, name: id, phone, initial: "x", tenantId } });
    for (const id of ["main", "local", "other", "instagram"]) {
      await prisma.conversation.create({ data: { id: `conv-${id}`, customerId: id, channel: id === "instagram" ? "instagram" : "whatsapp", lastMessage: "", status: "unassigned", assignee: "", tenantId } });
    }

    expect(await merge("main", "instagram")).toBe(409);
    expect(await merge("main", "other")).toBe(409);
    expect((await prisma.conversation.findUnique({ where: { id: "conv-other" } }))?.customerId).toBe("other");
    expect(await prisma.customer.count({ where: { tenantId } })).toBe(5);

    // The same number written differently, and a record without conversations, still merge.
    expect(await merge("main", "local")).toBe(200);
    expect(await merge("main", "empty")).toBe(200);
    expect((await prisma.conversation.findUnique({ where: { id: "conv-local" } }))?.customerId).toBe("main");
    expect(await prisma.customer.count({ where: { tenantId } })).toBe(3);
  });
});
