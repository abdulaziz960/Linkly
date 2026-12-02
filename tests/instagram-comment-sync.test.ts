import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dbPath = join(process.cwd(), "tests", ".tmp-instagram-comment-sync.db");
const tenantId = "tenant-ig-sync";
const accountId = "17841400000000002";
const now = Date.parse("2026-12-02T12:00:00Z");
const spies = vi.hoisted(() => ({ automations: vi.fn() }));
vi.mock("../lib/bot-engine", () => ({ shouldStartConversationClosed: vi.fn(async () => false) }));
vi.mock("../lib/automation-engine", () => ({ runInboundMessageAutomations: spies.automations }));

let hidden = false;
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeAll(async () => {
  if (existsSync(dbPath)) unlinkSync(dbPath);
  vi.stubEnv("DATABASE_URL", `file:${dbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-ig-sync-encryption-key");
  vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
    if (url.pathname.endsWith("/me")) return reply({ id: "app-scoped", user_id: accountId, username: "shop" });
    if (url.pathname.endsWith("/me/media")) return reply({ data: [{ id: "post-1", caption: "New offer", permalink: "https://instagram.com/p/1", comments_count: 3 }, { id: "post-2", comments_count: 0 }] });
    return reply({ data: hidden ? [] : [
      { id: "c-new", text: "How much?", timestamp: "2026-12-02T11:00:00+0000", from: { id: "501", username: "buyer" } },
      { id: "c-own", text: "Thanks", timestamp: "2026-12-02T10:00:00+0000", from: { id: accountId, username: "shop" } },
      { id: "c-old", text: "Old", timestamp: "2026-10-01T10:00:00+0000", from: { id: "502", username: "early" } }
    ] });
  }));
  const { ensureSchema } = await import("../lib/database");
  const { prisma } = await import("../lib/prisma");
  const { encryptSecret } = await import("../lib/secret-storage");
  await ensureSchema();
  await prisma.integrationSetting.create({ data: {
    id: "integration-ig-sync", tenantId, provider: "instagram", status: "connected",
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

describe("pulling Instagram comments into the inbox", () => {
  it("adds other people's recent comments once, without automatic messages", async () => {
    const { syncInstagramComments } = await import("../lib/instagram-comments-sync");
    expect(await syncInstagramComments(tenantId, now)).toEqual({ ok: true, posts: 2, counted: 3, returned: 3, added: 1 });
    expect(await syncInstagramComments(tenantId, now)).toMatchObject({ added: 0 });
    const { prisma } = await import("../lib/prisma");
    const messages = await prisma.message.findMany({ where: { conversation: { tenantId } } });
    expect(messages.map((m) => [m.id, m.text, m.sourceUrl])).toEqual([["ig-c-new", "تعليق: How much?", "https://instagram.com/p/1"]]);
    expect(spies.automations).not.toHaveBeenCalled();
  });

  it("reports when Instagram counts comments but returns none", async () => {
    hidden = true;
    const { syncInstagramComments } = await import("../lib/instagram-comments-sync");
    expect(await syncInstagramComments(tenantId, now)).toEqual({ ok: true, posts: 2, counted: 3, returned: 0, added: 0 });
  });
});
