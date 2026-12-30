import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const testDbPath = join(process.cwd(), "tests", ".tmp-recent-inbox.db");
const tenantId = "tenant-recent-inbox";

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

const user = { id: "u", name: "سارة", role: "مالك الحساب", email: "o@x.test", tenantId };
vi.mock("../lib/auth", () => ({ getCurrentUser: vi.fn(async () => user) }));

const minutes = (count: number) => new Date(Date.now() - count * 60_000).toISOString();
const DAY = 24 * 60;
async function conversation(id: string, assignee: string, messages: Array<{ direction: string; at: string; text?: string; author?: string }>, data: object = {}) {
  const { prisma } = await import("../lib/prisma");
  await prisma.customer.create({ data: { id: `cu-${id}`, name: id, phone: `9665${id}`, initial: "x", tenantId } });
  await prisma.conversation.create({ data: { id, customerId: `cu-${id}`, channel: "whatsapp", lastMessage: "", status: "assigned", assignee, tenantId, ...data } });
  await prisma.message.createMany({ data: messages.map((message, index) => ({ id: `${id}-${index}`, conversationId: id, direction: message.direction, text: message.text ?? `رسالة ${index}`, time: "", createdAt: message.at, author: message.author ?? "" })) });
}

describe("the inbox with only recent messages", () => {
  beforeAll(async () => {
    // 120 messages, the last one two days ago: the customer wrote first, then only the team.
    await conversation("long", "سارة", Array.from({ length: 120 }, (_, index) => ({ direction: index < 10 ? "in" : "out", at: minutes(2 * DAY + 120 - index), author: "سارة" })));
    await conversation("short", "خالد", [{ direction: "in", at: minutes(5) }]);
    // 80 messages today: all of them count in today's figures.
    await conversation("busy", "سارة", Array.from({ length: 80 }, (_, index) => ({ direction: "in", at: minutes(100 - index), text: "وين طلبي؟" })), { escalatedForMessageId: "busy-0" });
    // The message that raised this alert is far behind, and nobody answered.
    await conversation("alert", "سارة", Array.from({ length: 80 }, (_, index) => ({ direction: "in", at: minutes(3 * DAY - index), text: "وين طلبي؟" })), { escalatedForMessageId: "alert-0" });
    await conversation("dismissed", "سارة", Array.from({ length: 80 }, (_, index) => ({ direction: "in", at: minutes(3 * DAY - index), text: "وين طلبي؟" })), { escalatedForMessageId: "dismissed:dismissed-79" });
  });
  beforeEach(() => { user.role = "مالك الحساب"; });

  it("brings the latest 50 of each, and everything of the last day", async () => {
    const { getConversations } = await import("../lib/database");
    const all = new Map((await getConversations(tenantId)).map((item) => [item.id, item]));
    const recent = new Map((await getConversations(tenantId, undefined, { recent: true })).map((item) => [item.id, item]));
    expect(recent.get("long")?.messages.map((message) => message.id)).toEqual(all.get("long")?.messages.slice(-50).map((message) => message.id));
    expect(recent.get("busy")?.messages).toHaveLength(80);
    // Everything but the messages is the same as with the full history.
    for (const [id, item] of all) expect({ ...recent.get(id), messages: [], firstMessageTime: "" }).toEqual({ ...item, messages: [], firstMessageTime: "" });
    expect(recent.get("alert")?.isEscalated).toBe(true);
    expect(recent.get("dismissed")?.isEscalated).toBeUndefined();
    expect(recent.get("long")?.windowExpired).toBe(true);
    expect((await getConversations(tenantId, ["خالد"], { recent: true })).map((item) => [item.id, item.messages.length])).toEqual([["short", 1]]);
  });

  it("gives the whole thread to who may see the conversation, and the older messages of a period to the reports", async () => {
    const { prisma } = await import("../lib/prisma");
    const { GET: thread } = await import("../app/api/conversations/[id]/messages/route");
    const { GET: activity } = await import("../app/api/conversations/activity/route");
    const { getConversations } = await import("../lib/database");
    const { withActivity, withThread } = await import("../lib/conversation-window");
    const open = async (id: string) => thread(new NextRequest("http://localhost/x"), { params: Promise.resolve({ id }) });
    const since = async (at: string) => activity(new NextRequest(`http://localhost/x?since=${encodeURIComponent(at)}`));

    const full = (await (await open("long")).json()).data;
    expect(full).toHaveLength(120);
    const [long] = await getConversations(tenantId, undefined, { recent: true, id: "long" });
    expect(withThread(long, full).messages.map((message) => message.id)).toEqual(full.map((message: { id: string }) => message.id));
    // Nothing twice when it is merged again, or when the thread was loaded before the newest messages came.
    expect(withThread(withThread(long, full), full).messages).toHaveLength(120);
    expect(withThread(long, full.slice(0, 100)).messages).toHaveLength(120);

    const older = (await (await since(minutes(10 * DAY))).json()).data;
    expect(older.short).toBeUndefined();
    const [counted] = withActivity([long], older);
    expect(counted.messages.filter((message) => message.direction === "in")).toHaveLength(10);
    expect(counted.messages).toHaveLength(120);
    expect((await since("abc")).status).toBe(400);

    // An employee gets neither the thread nor the activity of a colleague's conversation.
    await prisma.employee.create({ data: { id: "e", name: "خالد", role: "موظف", status: "متصل", permissions: "", email: user.email, initial: "خ", tenantId } });
    user.role = "موظف";
    expect((await open("long")).status).toBe(404);
    expect((await open("short")).status).toBe(200);
    expect((await (await since(minutes(10 * DAY))).json()).data).toEqual({});
  });
});
