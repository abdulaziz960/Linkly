import { createHmac } from "crypto";
import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dbPath = join(process.cwd(), "tests", ".tmp-instagram-echo.db");
const tenantId = "tenant-ig-echo";
const accountId = "17841400000000001";
const customerIgId = "900000000000001";
const conversationId = `${tenantId}-ig-${customerIgId}`;
const secret = "test-ig-echo-secret";
const spies = vi.hoisted(() => ({ bot: vi.fn(), automations: vi.fn() }));
vi.mock("../lib/bot-engine", () => ({ runWhatsAppBot: vi.fn(), runChannelBot: spies.bot, startTemplateCatalog: vi.fn(), shouldStartConversationClosed: vi.fn(async () => false) }));
vi.mock("../lib/automation-engine", () => ({ runInboundMessageAutomations: spies.automations }));

beforeAll(async () => {
  if (existsSync(dbPath)) unlinkSync(dbPath);
  vi.stubEnv("DATABASE_URL", `file:${dbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("INSTAGRAM_APP_SECRET", secret);
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-ig-echo-encryption-key");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ username: "sample_customer" }), { status: 200 })));
  const { ensureSchema } = await import("../lib/database");
  const { prisma } = await import("../lib/prisma");
  const { encryptSecret } = await import("../lib/secret-storage");
  await ensureSchema();
  await prisma.integrationSetting.create({ data: {
    id: "integration-ig-echo", tenantId, provider: "instagram", status: "connected",
    businessName: "", wabaName: "", phoneNumber: "", phoneNumberId: "", wabaId: accountId,
    appId: "", configId: "", verifyToken: "", accessToken: encryptSecret("test-token"),
    webhookUrl: "/api/meta/webhook", updatedAt: new Date().toISOString()
  } });
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(dbPath + suffix)) unlinkSync(dbPath + suffix);
});

async function deliver(message: Record<string, unknown>) {
  const { POST } = await import("../app/api/meta/webhook/route");
  const body = JSON.stringify({ object: "instagram", entry: [{ id: accountId, messaging: [{ sender: { id: accountId }, recipient: { id: customerIgId }, timestamp: Date.now(), message }] }] });
  const response = await POST(new NextRequest("http://localhost/api/meta/webhook", { method: "POST", body, headers: { "Content-Type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` } }));
  expect(response.status).toBe(200);
}

describe("replies written in the Instagram app", () => {
  it("shows them in the customer's conversation as outgoing, without bot or automations", async () => {
    await deliver({ mid: "mid-app-1", text: "هلا", is_echo: true });
    await deliver({ mid: "mid-app-1", text: "هلا", is_echo: true });
    const { prisma } = await import("../lib/prisma");
    const messages = await prisma.message.findMany({ where: { conversationId } });
    expect(messages.map((m) => [m.id, m.direction, m.text, m.author])).toEqual([["ig-out-mid-app-1", "out", "هلا", "Instagram app"]]);
    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, include: { customer: true } });
    expect([conversation.unread, conversation.lastMessage, conversation.customer.name]).toEqual([0, "هلا", "sample_customer"]);
    expect(spies.bot).not.toHaveBeenCalled();
    expect(spies.automations).not.toHaveBeenCalled();
  });

  it("does not repeat a reply that was sent from Linkly", async () => {
    const { prisma } = await import("../lib/prisma");
    await prisma.message.create({ data: { id: "ig-out-mid-linkly-1", conversationId, direction: "out", text: "أهلاً", time: "10:00", createdAt: new Date().toISOString(), author: "موظف" } });
    await deliver({ mid: "mid-linkly-1", text: "أهلاً", is_echo: true });
    const rows = await prisma.message.findMany({ where: { id: { contains: "mid-linkly-1" } } });
    expect(rows.map((m) => m.author)).toEqual(["موظف"]);
  });
});
