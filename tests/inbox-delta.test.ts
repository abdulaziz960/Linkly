import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Conversation } from "../app/dashboard/types";
import { mergeInbox } from "../lib/conversation-window";

const testDbPath = join(process.cwd(), "tests", ".tmp-inbox-delta.db");
const tenantId = "tenant-inbox-delta";
const user = { id: "u", name: "سارة", role: "مالك الحساب", email: "o@x.test", tenantId };
let scope: string[] | undefined;
vi.mock("../lib/auth", () => ({ getCurrentUser: vi.fn(async () => user) }));
vi.mock("../lib/permissions-server", () => ({ getEmployeeForUser: vi.fn(async () => null), getVisibleAssigneeNames: vi.fn(async () => scope) }));
vi.mock("../lib/automation-engine", () => ({ processDueAutomations: vi.fn(async () => undefined) }));
vi.setConfig({ testTimeout: 120_000 });

type Handler = (request: NextRequest) => Promise<Response>;
let servers: Handler[];
let prisma: typeof import("../lib/prisma").prisma;
let getConversations: typeof import("../lib/database").getConversations;

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
  const other = (await import("../app/api/conversations/route")).GET;
  // A second copy of the server, with its own memory.
  vi.resetModules();
  servers = [other, (await import("../app/api/conversations/route")).GET];
  ({ prisma } = await import("../lib/prisma"));
  ({ getConversations } = await import("../lib/database"));
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterAll(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const text = (value: unknown) => JSON.stringify(value);

/** What fetchData in DashboardClient.tsx does. `lose`: the answer never arrives. */
class Tab {
  etag = "";
  list: Conversation[] = [];
  async poll(server: Handler, lose = false) {
    const response = await server(new NextRequest("http://localhost/api/conversations?recent=1&delta=1", this.etag ? { headers: { "If-None-Match": this.etag } } : undefined));
    if (response.status === 304) return "same";
    const payload = await response.json();
    if (lose) return "lost";
    const held = this.list;
    this.list = payload.delta ? mergeInbox(held, payload) : payload.data;
    this.etag = response.headers.get("etag") as string;
    if (payload.delta) {
      const changed = new Set(payload.data.map((item: Conversation) => item.id));
      const before = new Map(held.map((item) => [item.id, item]));
      for (const item of this.list) if (!changed.has(item.id) && before.get(item.id) !== item) throw new Error("an unchanged conversation was replaced");
    }
    return payload.delta ? "delta" : "full";
  }
}

let counter = 0;
async function message(conversationId: string, data: object = {}) {
  const id = `m${counter++}`;
  await prisma.message.create({ data: { id, conversationId, direction: "in", text: "وين طلبي؟", time: "", createdAt: ago(0), ...data } });
  return id;
}
async function conversation(data: object = {}) {
  const id = `c${counter++}`;
  await prisma.customer.create({ data: { id: `cu-${id}`, name: id, phone: `9665${id}`, initial: "x", tenantId } });
  await prisma.conversation.create({ data: { id, customerId: `cu-${id}`, channel: "whatsapp", lastMessage: "", status: "assigned", assignee: "سارة", tenantId, lastActivityAt: ago(0), ...data } });
  return id;
}

beforeEach(async () => {
  scope = undefined;
  await prisma.conversationTag.deleteMany();
  await prisma.message.deleteMany();
  await prisma.conversation.deleteMany({ where: { tenantId } });
  await prisma.customer.deleteMany({ where: { tenantId } });
});

describe("the inbox as changes only", () => {
  it("always ends with the list a full download gives", async () => {
    let seed = 7;
    const random = (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * below); };
    const pick = <T,>(values: T[]) => values[random(values.length)];
    const people = ["سارة", "خالد", "بدون موظف"];
    for (let index = 0; index < 25; index++) {
      // Some share the same last activity, some have more messages than the inbox carries, and many are about to turn a day old.
      const id = await conversation({ assignee: pick(people), channel: pick(["whatsapp", "whatsapp", "telegram", "linkedin"]), lastActivityAt: ago(random(4) * 1000) });
      const count = index % 5 === 0 ? 55 + random(10) : random(6);
      for (let item = 0; item < count; item++) await message(id, { direction: pick(["in", "out"]), createdAt: ago(DAY - random(900_000)) });
    }
    let step = 0;
    const kinds: Record<string, (id: string) => Promise<unknown>> = {
      inbound: async (id) => { await message(id); await prisma.conversation.update({ where: { id }, data: { lastActivityAt: ago(0), lastMessage: "جديدة", unread: { increment: 1 } } }); },
      outbound: async (id) => { await message(id, { direction: "out", deliveryStatus: "sent", author: "سارة" }); await prisma.conversation.update({ where: { id }, data: { lastActivityAt: ago(0) } }); },
      late: (id) => message(id, { createdAt: ago(random(2 * DAY)) }),
      receipt: (id) => prisma.message.updateMany({ where: { conversationId: id, direction: "out" }, data: { deliveryStatus: pick(["delivered", "read", "failed"]), deliveryError: pick(["", "131047"]) } }),
      assign: (id) => prisma.conversation.update({ where: { id }, data: { assignee: pick(people) } }),
      status: (id) => prisma.conversation.update({ where: { id }, data: { status: pick(["assigned", "closed"]), closedAt: ago(0) } }),
      stage: (id) => prisma.conversation.update({ where: { id }, data: { pipelineStage: pick(["جديد", "مهتم"]), dealValue: random(100) } }),
      escalate: async (id) => prisma.conversation.update({ where: { id }, data: { escalatedForMessageId: (await prisma.message.findFirst({ where: { conversationId: id } }))?.id ?? "" } }),
      tag: async (id) => { const tag = { conversationId: id, tagName: pick(["مهم", "شكوى"]) }; if (!(await prisma.conversationTag.deleteMany({ where: tag })).count) await prisma.conversationTag.create({ data: tag }); },
      rename: (id) => prisma.customer.update({ where: { id: `cu-${id}` }, data: { name: `اسم ${random(1000)}` } }),
      attachment: async (id) => prisma.message.update({ where: { id: await message(id) }, data: { attachmentType: "image", attachmentUrl: pick(["data:image/png;base64,AAAA", "https://x.test/a.png"]), attachmentMime: "image/png" } }),
      transcript: async (id) => prisma.message.updateMany({ where: { conversationId: id, direction: "in" }, data: { transcript: "ن".repeat(step + 1) } }),
      deletedText: async (id) => { await prisma.message.updateMany({ where: { conversationId: id }, data: { text: "تم حذف الرسالة" } }); await prisma.conversation.update({ where: { id }, data: { lastMessage: `حذف ${random(1000)}` } }); },
      create: () => conversation({ assignee: pick(people) }),
      delete: async (id) => { await prisma.conversationTag.deleteMany({ where: { conversationId: id } }); await prisma.message.deleteMany({ where: { conversationId: id } }); await prisma.conversation.delete({ where: { id } }); },
      merge: async (id) => { const into = (await prisma.conversation.findFirst({ where: { tenantId, id: { notIn: [id, ...clocks] } } }))!.id; await prisma.message.updateMany({ where: { conversationId: id }, data: { conversationId: into } }); await kinds.delete(id); },
      many: () => prisma.conversation.updateMany({ where: { tenantId, status: "closed" }, data: { lastActivityAt: ago(0), unread: random(5) } }),
    };
    const clocks = await Promise.all(people.map((assignee) => conversation({ assignee })));
    const views = [undefined, ["خالد"], ["سارة", "بدون موظف"]];
    // Two tabs that ask after every change, one that often misses some, one whose answers are often lost, and one whose scope keeps changing.
    const tabs = Array.from({ length: 5 }, () => new Tab());
    const answers: Record<string, number> = {};
    for (step = 0; step < 400; step++) {
      vi.setSystemTime(Date.now() + random(6000));
      const ids = (await prisma.conversation.findMany({ where: { tenantId, id: { notIn: clocks } }, select: { id: true }, orderBy: { id: "asc" } })).map((row) => row.id);
      const kind = pick(Object.keys(kinds).filter((name) => ids.length > 10 || (name !== "delete" && name !== "merge")));
      await kinds[kind](pick(ids));
      // Whatever it was, every scope's fingerprint moves (what it cannot see has its own test below).
      await prisma.conversation.updateMany({ where: { id: { in: clocks } }, data: { lastMessage: `${step}` } });
      for (const [index, tab] of tabs.entries()) {
        if (index === 2 && random(4)) continue;
        scope = index === 4 ? pick(views) : views[index % 2];
        const answer = await tab.poll(index < 2 ? servers[0] : pick(servers), index === 3 && random(2) === 0);
        answers[answer] = (answers[answer] ?? 0) + 1;
        if (answer === "lost") continue;
        const full = await getConversations(tenantId, scope, { recent: true });
        if (text(tab.list) !== text(full)) expect({ step, kind, index, answer, list: tab.list }).toEqual({ step, kind, index, answer, list: JSON.parse(text(full)) });
      }
    }
    expect(answers.delta).toBeGreaterThan(500);
  });

  it("answers a client that does not ask for changes exactly as before", async () => {
    const id = await conversation();
    const get = (etag = "", query = "?recent=1") => servers[0](new NextRequest(`http://localhost/api/conversations${query}`, { headers: { "If-None-Match": etag } }));
    const etag = (await get()).headers.get("etag") as string;
    await message(id);
    const body = text({ ok: true, data: await getConversations(tenantId, undefined, { recent: true }) });
    const response = await get(etag);
    expect(await response.text()).toBe(body);
    // An ETag from another server, scope or workspace: the whole inbox.
    expect(await (await get('"unknown"', "?recent=1&delta=1")).text()).toBe(body);
    expect(JSON.parse(await (await get(etag, "?recent=1&delta=1")).text())).toMatchObject({ delta: true, at: [0], removed: [], data: [{ id }] });
    expect(await (await get("", "")).text()).toBe(text({ ok: true, data: await getConversations(tenantId) }));
  });

  it("brings what the fingerprint cannot see within 30 seconds, still as a change", async () => {
    const id = await conversation();
    await conversation();
    const messageId = await message(id, { text: "قبل" });
    const tab = new Tab();
    await tab.poll(servers[0]);
    await prisma.message.update({ where: { id: messageId }, data: { text: "بعد" } });
    vi.setSystemTime(Date.now() + 30_000);
    expect(await tab.poll(servers[0])).toBe("delta");
    expect(text(tab.list)).toBe(text(await getConversations(tenantId, undefined, { recent: true })));
  });

  it("merges an answer that arrives late into the list it was made for", async () => {
    const id = await conversation();
    const tab = new Tab();
    await tab.poll(servers[0]);
    const slow = Object.assign(new Tab(), { etag: tab.etag, list: tab.list });
    await message(id);
    await slow.poll(servers[0]);
    await conversation();
    await tab.poll(servers[0]);
    // The slow answer wins the cache: the next request starts from it and catches up.
    await slow.poll(servers[0]);
    expect(text(slow.list)).toBe(text(tab.list));
  });
});
