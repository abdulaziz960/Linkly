import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const alerts: string[] = [];
vi.mock("../lib/push-notifications", () => ({ notifyTenant: async (_: string, payload: { body: string }) => { alerts.push(payload.body); } }));

const testDbPath = join(process.cwd(), "tests", ".tmp-catalog-arrival.db");

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  process.env.DATABASE_URL = `file:${testDbPath}`;
  process.env.AUTH_SECRET = "test-auth-secret-with-at-least-32-characters";
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
  const { ensureCatalogSchema } = await import("../lib/catalog-schema");
  await ensureCatalogSchema();
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

describe("curbside arrival", () => {
  it("recognises the button and the typed words only", async () => {
    const { isArrivalMessage, ARRIVED_ID } = await import("../lib/catalog-arrival");
    expect(isArrivalMessage(ARRIVED_ID, "")).toBe(true);
    expect(isArrivalMessage(undefined, "وصلت")).toBe(true);
    expect(isArrivalMessage(undefined, "أنا وصلت 🚗")).toBe(true);
    expect(isArrivalMessage(undefined, "متى وصلت شحنتي؟")).toBe(false);
    expect(isArrivalMessage("buy_1", "وصلت")).toBe(false);
  });

  it("alerts the team once for a curbside order and ignores other chats", async () => {
    const { recordArrival, getOrderArrivals } = await import("../lib/catalog-arrival");
    const { recordOrderPickup } = await import("../lib/catalog-pickup");
    const { prisma } = await import("../lib/prisma");
    const now = new Date("2026-03-18T13:00:00.000Z");
    await prisma.customer.create({ data: { id: "cu1", name: "خالد", phone: "966500000222", initial: "خ", tenantId: "t1" } });
    await prisma.conversation.create({ data: { id: "c1", customerId: "cu1", channel: "whatsapp", lastMessage: "x", status: "closed", assignee: "بدون موظف", lastActivityAt: now.toISOString(), tenantId: "t1" } });
    await prisma.catalogOrder.create({ data: { id: "o1", tenantId: "t1", conversationId: "c1", customerName: "خالد", customerPhone: "966500000222", productId: "p", productName: "كيكة", unitPrice: 24, quantity: 1, total: 24, currency: "SAR", status: "new", createdAt: now.toISOString(), updatedAt: now.toISOString() } });
    expect(await recordArrival("t1", "c1", now)).toBe("");
    await recordOrderPickup("o1", { kind: "car", plate: "أ ب ج 1234", carDetails: "كامري" });
    expect(await recordArrival("t2", "c1", now)).toBe("");
    expect(await recordArrival("t1", "c1", now)).toContain("وصلنا تنبيهك");
    expect(await recordArrival("t1", "c1", new Date(now.getTime() + 60_000))).toContain("تنبيهك واصل");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain("أ ب ج 1234");
    expect((await getOrderArrivals(["o1"])).get("o1")).toBe(now.toISOString());
    expect((await prisma.conversation.findUnique({ where: { id: "c1" } }))?.status).toBe("unassigned");
  });
});
