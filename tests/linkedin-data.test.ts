import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-linkedin-data.db");
const tenantId = "tenant-linkedin";
const owner = { id: "user-li", name: "المالك", email: "owner@example.com", role: "مالك الحساب", tenantId };
const notify = vi.fn().mockResolvedValue(undefined);
const webhook = vi.fn().mockResolvedValue(undefined);

vi.mock("../lib/auth", () => ({ authCookieName: "audiencew_session", getCurrentUser: async () => owner }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/push-notifications", async (original) => ({ ...(await original<object>()), notifyTenant: notify }));
vi.mock("../lib/webhooks", async (original) => ({ ...(await original<object>()), triggerWebhookEvent: webhook }));

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const comment = (id: string, member: string, hours: number, text = `نص ${id}`) => ({ commentId: `urn:li:comment:${id}`, actorUrn: `urn:li:person:${member}`, actorName: "", text, createdAt: ago(hours), postUrn: "urn:li:share:1" });
const conversationOf = (member: string) => `${tenantId}-li-urn:li:person:${member}`;

async function store(...items: ReturnType<typeof comment>[]) {
  const { storeLinkedinComment } = await import("../lib/linkedin-inbox");
  for (const item of items) await storeLinkedinComment({ tenantId, comment: item });
}

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
});

beforeEach(async () => {
  notify.mockClear();
  webhook.mockClear();
  const { prisma } = await import("../lib/prisma");
  await prisma.message.deleteMany({ where: { conversation: { tenantId } } });
  await prisma.conversation.deleteMany({ where: { tenantId } });
  await prisma.customer.deleteMany({ where: { tenantId } });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

describe("LinkedIn comments are kept 48 hours at most", () => {
  it("deletes an expired comment with its commenter, and keeps a recent one", async () => {
    const { prisma } = await import("../lib/prisma");
    const { purgeExpiredLinkedinComments } = await import("../lib/linkedin-data");
    await store(comment("old", "a", 49), comment("new", "b", 47));
    expect(await purgeExpiredLinkedinComments()).toEqual({ deleted: 1 });
    expect(await prisma.conversation.findMany({ where: { tenantId }, select: { id: true } })).toEqual([{ id: conversationOf("b") }]);
    expect(await prisma.customer.count({ where: { tenantId } })).toBe(1);
    expect(await prisma.message.count({ where: { conversation: { tenantId } } })).toBe(1);
  });

  it("keeps the Page's reply but no copy of the comment it answered", async () => {
    const { prisma } = await import("../lib/prisma");
    const { purgeExpiredLinkedinComments } = await import("../lib/linkedin-data");
    await store(comment("old", "a", 50, "كلام خاص"));
    await prisma.message.create({ data: { id: "reply-1", conversationId: conversationOf("a"), direction: "out", text: "رد على التعليق: شكرًا", time: "09:00", createdAt: ago(49), replyToMessageId: "li-urn:li:comment:old", replyToText: "تعليق: كلام خاص", replyToAuthor: "LinkedIn" } });
    await purgeExpiredLinkedinComments(tenantId);
    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationOf("a") }, include: { messages: true } });
    expect(conversation).toMatchObject({ lastMessage: "رد على التعليق: شكرًا", unread: 0 });
    expect(conversation.messages).toHaveLength(1);
    expect(JSON.stringify(conversation)).not.toContain("كلام خاص");
  });

  it("leaves other channels alone, however old", async () => {
    const { prisma } = await import("../lib/prisma");
    const { purgeExpiredLinkedinComments } = await import("../lib/linkedin-data");
    await prisma.customer.create({ data: { id: "wa-1", tenantId, name: "سعد", phone: "966500000001", initial: "س" } });
    await prisma.conversation.create({ data: { id: "wa-1", tenantId, customerId: "wa-1", channel: "whatsapp", lastMessage: "x", status: "assigned", assignee: "" } });
    await prisma.message.create({ data: { id: "wa-m", conversationId: "wa-1", direction: "in", text: "x", time: "09:00", createdAt: ago(900) } });
    expect(await purgeExpiredLinkedinComments()).toEqual({ deleted: 0 });
    expect(await prisma.message.count({ where: { id: "wa-m" } })).toBe(1);
  });

  it("never serves an expired comment from the inbox", async () => {
    await store(comment("old", "a", 60, "كلام قديم"), comment("new", "b", 1, "كلام جديد"));
    const { GET } = await import("../app/api/conversations/route");
    const body = await (await GET(new NextRequest("http://localhost/api/conversations"))).text();
    expect(body).toContain("كلام جديد");
    expect(body).not.toContain("كلام قديم");
  });

  it("deletes everything when the Page is disconnected", async () => {
    const { prisma } = await import("../lib/prisma");
    const { PATCH } = await import("../app/api/settings/integration/route");
    await store(comment("new", "b", 1));
    const response = await PATCH(new NextRequest("http://localhost/api/settings/integration?channel=linkedin", { method: "PATCH", body: JSON.stringify({ reset: true, accessToken: "" }) }));
    expect(response.status).toBe(200);
    expect(await prisma.conversation.count({ where: { tenantId } })).toBe(0);
    expect(await prisma.customer.count({ where: { tenantId } })).toBe(0);
  });
});

describe("LinkedIn commenters stay out of sales, campaigns and exports", () => {
  it("is not a contact, a segment member, an API customer or part of an export", async () => {
    const { prisma } = await import("../lib/prisma");
    // A URN with enough digits to look like a phone number once the letters are dropped.
    await store(comment("new", "a966500000009", 1));
    await prisma.customer.create({ data: { id: "wa-2", tenantId, name: "سعد", phone: "966500000002", initial: "س" } });
    await prisma.conversation.create({ data: { id: "wa-2", tenantId, customerId: "wa-2", channel: "whatsapp", lastMessage: "x", status: "assigned", assignee: "", lastActivityAt: ago(1) } });
    await prisma.message.create({ data: { id: "wa-m2", conversationId: "wa-2", direction: "in", text: "x", time: "09:00", createdAt: ago(1) } });

    const { getCustomers } = await import("../lib/database");
    expect((await getCustomers(tenantId)).map((customer) => customer.id)).toEqual(["wa-2"]);
    const { resolveSegmentRecipients } = await import("../lib/segments");
    expect((await resolveSegmentRecipients(tenantId, { tagNames: [], inactiveDays: 0 } as never)).map((row) => row.phone)).toEqual(["966500000002"]);
    const { listApiCustomers } = await import("../lib/developer-api");
    expect((await listApiCustomers(tenantId, { limit: 10 })).items.map((item) => item.id)).toEqual(["wa-2"]);
    const { loadConversationExport } = await import("../lib/conversation-export");
    const exported = await loadConversationExport(tenantId, undefined, { from: "", to: "", start: ago(24), end: ago(0) }, { includeNotes: true, includeAttachments: true });
    expect(exported.conversations.map((conversation) => conversation.id)).toEqual(["wa-2"]);
  });

  it("tells the team without the comment's text, and calls no webhook", async () => {
    await store(comment("new", "b", 1, "كلام خاص"));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(notify.mock.calls)).not.toContain("كلام خاص");
    expect(webhook).not.toHaveBeenCalled();
  });

  it("cannot be moved on the leads pipeline or sent to the AI", async () => {
    await store(comment("new", "b", 1));
    const { setLeadStatus } = await import("../lib/tiktok-events");
    const { getTenantStages } = await import("../lib/pipeline-stages");
    const [stage] = await getTenantStages(tenantId) as unknown[];
    const status = typeof stage === "string" ? stage : (stage as { name: string }).name;
    expect(await setLeadStatus({ tenantId, conversationId: conversationOf("b"), status, actor: "x" })).toMatchObject({ ok: false, code: 400 });
    const { isGoogleAiExcludedChannel } = await import("../lib/google-ai-channel");
    expect(isGoogleAiExcludedChannel("linkedin")).toBe(true);
  });
});
