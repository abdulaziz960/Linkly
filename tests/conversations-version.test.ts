import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const testDbPath = join(process.cwd(), "tests", ".tmp-conversations-version.db");
const tenantId = "tenant-conv-version";
let signedIn = true;
let signedInTenant = tenantId;
let visibleNames: string[] | undefined;
vi.mock("../lib/auth", () => ({ getCurrentUser: vi.fn(async () => (signedIn ? { id: "u1", name: "Owner", email: "owner@version.test", role: "مالك الحساب", tenantId: signedInTenant } : null)) }));
vi.mock("../lib/permissions-server", () => ({ getEmployeeForUser: vi.fn(async () => null), getVisibleAssigneeNames: vi.fn(async () => visibleNames) }));
vi.setConfig({ testTimeout: 120_000 });

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

async function version() {
  const { GET } = await import("../app/api/conversations/version/route");
  const response = await GET(new NextRequest("https://linklysa.io/api/conversations/version"));
  return { status: response.status, version: ((await response.json()) as { version?: string }).version };
}

describe("GET /api/conversations/version", () => {
  it("needs a sign-in", async () => {
    signedIn = false;
    expect((await version()).status).toBe(401);
    signedIn = true;
  });

  it("stays the same while nothing changes and moves on a new message, a delivery update, a status change and a tag", async () => {
    const { ensureSchema } = await import("../lib/database");
    await ensureSchema();
    const { prisma } = await import("../lib/prisma");
    const now = new Date().toISOString();
    await prisma.customer.create({ data: { id: "cust-v", name: "عميل", phone: "966500000001", initial: "ع", tenantId } });
    await prisma.conversation.create({ data: { id: "conv-v", customerId: "cust-v", channel: "whatsapp", lastMessage: "hi", status: "مفتوحة", assignee: "بدون موظف", tenantId, lastActivityAt: now } });
    await prisma.message.create({ data: { id: "m1", conversationId: "conv-v", direction: "out", text: "hi", time: "10:00", createdAt: now, deliveryStatus: "sent" } });

    const first = await version();
    expect(first.status).toBe(200);
    expect((await version()).version).toBe(first.version);

    await prisma.message.create({ data: { id: "m2", conversationId: "conv-v", direction: "in", text: "جديدة", time: "10:01", createdAt: new Date(Date.now() + 1000).toISOString() } });
    const afterMessage = (await version()).version;
    expect(afterMessage).not.toBe(first.version);

    await prisma.message.update({ where: { id: "m1" }, data: { deliveryStatus: "read" } });
    const afterRead = (await version()).version;
    expect(afterRead).not.toBe(afterMessage);

    await prisma.conversation.update({ where: { id: "conv-v" }, data: { status: "مغلقة" } });
    const afterStatus = (await version()).version;
    expect(afterStatus).not.toBe(afterRead);

    // A file attached to a message after it was stored (incoming media is downloaded in parallel) moves it too.
    await prisma.message.update({ where: { id: "m2" }, data: { attachmentType: "image", attachmentUrl: "data:image/jpeg;base64,AAAA", attachmentName: "a.jpg", attachmentMime: "image/jpeg" } });
    const afterAttach = (await version()).version;
    expect(afterAttach).not.toBe(afterStatus);

    await prisma.conversationTag.create({ data: { conversationId: "conv-v", tagName: "مهم" } }).catch(() => undefined);
    expect((await version()).version).not.toBe(afterAttach);
  });

  it("GET /api/conversations answers an unchanged inbox from memory and rebuilds the moment something changes", async () => {
    const { GET } = await import("../app/api/conversations/route");
    const { prisma } = await import("../lib/prisma");
    const fetchInbox = async (etag?: string) => GET(new NextRequest("https://linklysa.io/api/conversations", { headers: etag ? { "if-none-match": etag } : {} }));
    const first = await fetchInbox();
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag") as string;
    const firstBody = await first.text();

    // Nothing changed: same answer, and a 304 for a client that already holds it.
    const again = await fetchInbox();
    expect(again.status).toBe(200);
    expect(await again.text()).toBe(firstBody);
    expect((await fetchInbox(etag)).status).toBe(304);

    // A new message shows in the very next request (no waiting for the cache to age out).
    await prisma.message.create({ data: { id: "m-cache", conversationId: "conv-v", direction: "in", text: "رسالة بعد التخزين المؤقت", time: "10:09", createdAt: new Date(Date.now() + 5000).toISOString() } });
    const changed = await fetchInbox(etag);
    expect(changed.status).toBe(200);
    expect(await changed.text()).toContain("رسالة بعد التخزين المؤقت");

    // So does a tag swapped for another one (same number of tags).
    await prisma.conversationTag.deleteMany({ where: { conversationId: "conv-v" } });
    await prisma.conversationTag.create({ data: { conversationId: "conv-v", tagName: "عاجل" } });
    const afterTag = await fetchInbox();
    expect(await afterTag.text()).toContain("عاجل");
  });
});

describe("what the live check sees, in a recent conversation and in a quiet one", () => {
  const tenant = "tenant-version-matrix";
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

  it.each([["recent", 1], ["quiet", 200]] as const)("%s conversation", async (kind, age) => {
    const { prisma } = await import("../lib/prisma");
    const { inboxFingerprint } = await import("../lib/conversations-version");
    const conversationId = `conv-${kind}`;
    const customer = { name: "عميل", initial: "ع", tenantId: tenant };
    // The merge below moves the conversation to a second customer with the same name and phone.
    await prisma.customer.createMany({ data: [{ ...customer, id: `cust-${kind}`, phone: `96650${age}` }, { ...customer, id: `twin-${kind}`, phone: `96650${age}` }] });
    await prisma.conversation.create({ data: { id: conversationId, customerId: `cust-${kind}`, channel: "whatsapp", lastMessage: "hi", status: "assigned", assignee: "سارة", tenantId: tenant, lastActivityAt: daysAgo(age) } });
    const message = (id: string, createdAt: string, direction = "in") => ({ data: { id: `${kind}-${id}`, conversationId, direction, text: "hi", time: "10:00", createdAt } });
    await prisma.message.create(message("m1", daysAgo(age), "out"));
    await prisma.conversationTag.create({ data: { conversationId, tagName: "مهم" } });

    const where = { id: conversationId };
    const m1 = { id: `${kind}-m1` };
    const values = async () => [await inboxFingerprint(tenant, undefined, daysAgo(7).slice(0, 10)), await inboxFingerprint(tenant, undefined)];
    /** Whether [the live check, the complete fingerprint the inbox request uses] moved. */
    const moves = async (change: () => Promise<unknown>) => {
      const before = await values();
      expect(await values()).toEqual(before);
      await change();
      const after = await values();
      return [before[0] !== after[0], before[1] !== after[1]];
    };
    const always = [true, true];
    // Changes to a message alone: the 30-second refresh brings those of a quiet conversation.
    const messageOnly = [kind === "recent", true];

    for (const deliveryStatus of ["sent", "delivered", "read"]) expect(await moves(() => prisma.message.update({ where: m1, data: { deliveryStatus } })), deliveryStatus).toEqual(messageOnly);
    expect(await moves(() => prisma.message.update({ where: m1, data: { transcript: "نص" } })), "transcript").toEqual(messageOnly);
    expect(await moves(() => prisma.message.update({ where: m1, data: { attachmentType: "image" } })), "attachment").toEqual(messageOnly);
    expect(await moves(() => prisma.message.create(message("note", new Date().toISOString(), "note"))), "system note").toEqual(messageOnly);
    expect(await moves(() => prisma.message.delete({ where: { id: `${kind}-note` } })), "message deleted").toEqual(messageOnly);

    expect(await moves(async () => {
      await prisma.conversationTag.deleteMany({ where: { conversationId } });
      await prisma.conversationTag.create({ data: { conversationId, tagName: "عاجل" } });
    }), "tag swap").toEqual(always);
    for (const data of [{ assignee: "خالد" }, { status: "closed" }, { pipelineStage: "تم البيع" }, { dealValue: 10.5 }, { lastMessage: "تم حذف هذه الرسالة" }]) expect(await moves(() => prisma.conversation.update({ where, data })), JSON.stringify(data)).toEqual(always);
    expect(await moves(() => prisma.conversation.update({ where, data: { customerId: `twin-${kind}` } })), "merge").toEqual(always);
    expect(await moves(() => prisma.customer.update({ where: { id: `twin-${kind}` }, data: { name: "اسم جديد" } })), "rename").toEqual(always);

    // Real messages, in or out, move last_activity_at with them, which also brings a quiet conversation back.
    for (const direction of ["in", "out"]) {
      const at = new Date().toISOString();
      await prisma.conversation.update({ where, data: { lastActivityAt: daysAgo(age) } });
      expect(await moves(() => prisma.$transaction([prisma.message.create(message(direction, at, direction)), prisma.conversation.update({ where, data: { lastActivityAt: at } })])), direction).toEqual(always);
    }
    expect(await moves(() => prisma.message.update({ where: { id: `${kind}-out` }, data: { deliveryStatus: "read" } })), "receipt of the new message").toEqual(always);

    expect(await moves(async () => {
      await prisma.message.deleteMany({ where: { conversationId } });
      await prisma.conversationTag.deleteMany({ where: { conversationId } });
      await prisma.conversation.delete({ where });
    }), "conversation deleted").toEqual(always);
  });

  it("shares an answer only between tabs that see the same conversations", async () => {
    const { prisma } = await import("../lib/prisma");
    vi.stubEnv("SHORT_CACHE_FORCE", "1");
    try {
      const add = (id: string, tenantId: string, assignee: string) => prisma.customer.create({ data: { id, name: id, phone: id, initial: "ع", tenantId, conversations: { create: { id, channel: "whatsapp", lastMessage: "hi", status: "assigned", assignee, tenantId } } } });
      await add("scope-a1", "tenant-scope-a", "سارة");
      await add("scope-a2", "tenant-scope-a", "خالد");
      await add("scope-b1", "tenant-scope-b", "سارة");
      const as = async (tenantId: string, names?: string[]) => {
        signedInTenant = tenantId;
        visibleNames = names;
        return (await version()).version;
      };
      const seen = [await as("tenant-scope-a"), await as("tenant-scope-a", ["سارة"]), await as("tenant-scope-a", ["خالد"]), await as("tenant-scope-b", ["سارة"])];
      expect(new Set(seen).size).toBe(4);

      // Within the few shared seconds another tab of the same scope gets the same answer; no other scope does.
      const both = await as("tenant-scope-a", ["سارة", "خالد"]);
      await prisma.conversation.update({ where: { id: "scope-a1" }, data: { status: "closed" } });
      expect(await as("tenant-scope-a", ["خالد", "سارة"])).toBe(both);
      expect(await as("tenant-scope-a", ["سارة", "منى"])).not.toBe(seen[1]);
    } finally {
      vi.stubEnv("SHORT_CACHE_FORCE", "");
      signedInTenant = tenantId;
      visibleNames = undefined;
    }
  });
});
