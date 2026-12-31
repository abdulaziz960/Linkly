import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-response-sla.db");
const tenantId = "tenant-response-sla";

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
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

const OLD_ENOUGH = new Date(Date.now() - 40 * 60000).toISOString();

async function seedConversation(params: { id: string; assignee: string; lastDirection: "in" | "out"; lastActivityAt?: string; channel?: string }) {
  const { prisma } = await import("../lib/prisma");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();

  const customerId = `cust-${params.id}`;
  await prisma.customer.create({ data: { id: customerId, name: "عميل تجريبي", phone: "966500000000", initial: "ع", tenantId } });
  const activityAt = params.lastActivityAt ?? OLD_ENOUGH;
  await prisma.conversation.create({
    data: {
      id: params.id,
      customerId,
      channel: params.channel ?? "whatsapp",
      lastMessage: "مرحبا",
      status: params.assignee === "بدون موظف" ? "unassigned" : "assigned",
      assignee: params.assignee,
      lastActivityAt: activityAt,
      tenantId
    }
  });
  await prisma.message.create({
    data: {
      id: `msg-${params.id}`,
      conversationId: params.id,
      direction: params.lastDirection,
      text: "مرحبا",
      time: "00:00",
      createdAt: activityAt
    }
  });
}

describe("escalateUnansweredConversations", () => {
  it("does not escalate a customer who only closed the chat, but does when the same word accepts an offer", async () => {
    const { prisma } = await import("../lib/prisma");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    for (const [id, reply] of [["conv-sla-closing", "تم تأكيد طلبك"], ["conv-sla-accepting", "تبي نحجز لك الموعد؟"]]) {
      await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
      await prisma.message.update({ where: { id: `msg-${id}` }, data: { text: "تمام" } });
      await prisma.message.create({ data: { id: `reply-${id}`, conversationId: id, direction: "out", text: reply, time: "00:00", createdAt: new Date(Date.now() - 50 * 60000).toISOString() } });
    }

    await escalateUnansweredConversations();

    const escalatedFor = async (id: string) => (await prisma.conversation.findUnique({ where: { id } }))?.escalatedForMessageId;
    expect(await escalatedFor("conv-sla-closing")).toBe("");
    expect(await escalatedFor("conv-sla-accepting")).toBe("msg-conv-sla-accepting");
  });

  it("takes an earlier escalation of a closing message out of the escalated list, leaving the thread as it was", async () => {
    const { prisma } = await import("../lib/prisma");
    const { getConversations } = await import("../lib/database");
    const id = "conv-sla-old-closing";
    await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
    await prisma.message.update({ where: { id: `msg-${id}` }, data: { text: "يعطيك العافية" } });
    await prisma.conversation.update({ where: { id }, data: { escalatedForMessageId: `msg-${id}` } });

    const conversation = (await getConversations(tenantId)).find((item) => item.id === id);
    expect(conversation?.isEscalated).toBeUndefined();
    expect(conversation?.messages).toHaveLength(1);
  });

  it("escalates a conversation whose last (inbound) message has gone unanswered past the SLA window", async () => {
    const { prisma } = await import("../lib/prisma");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await seedConversation({ id: "conv-sla-unanswered", assignee: "بدون موظف", lastDirection: "in" });

    const result = await escalateUnansweredConversations();
    expect(result.escalated).toBeGreaterThanOrEqual(1);

    const conversation = await prisma.conversation.findUnique({ where: { id: "conv-sla-unanswered" } });
    expect(conversation?.escalatedForMessageId).toBe("msg-conv-sla-unanswered");

    const messages = await prisma.message.findMany({ where: { conversationId: "conv-sla-unanswered", sourceType: "system_escalation" } });
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toContain("تم تصعيد هذه المحادثة تلقائيًا لعدم الرد خلال 30 دقيقة");
  });

  it("still reports isEscalated true after escalating, even though the escalation note itself is now the newest message", async () => {
    const { getConversations } = await import("../lib/database");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await seedConversation({ id: "conv-sla-still-flagged", assignee: "بدون موظف", lastDirection: "in" });

    await escalateUnansweredConversations();

    const conversations = await getConversations(tenantId);
    const conversation = conversations.find((item) => item.id === "conv-sla-still-flagged");
    expect(conversation?.isEscalated).toBe(true);
  });

  it("keeps the inbox list's displayed time/direction on the customer's own unanswered message, not the escalation note that lands right after it", async () => {
    const { getConversations } = await import("../lib/database");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await seedConversation({ id: "conv-sla-preview-time", assignee: "بدون موظف", lastDirection: "in" });

    await escalateUnansweredConversations();

    const conversations = await getConversations(tenantId);
    const conversation = conversations.find((item) => item.id === "conv-sla-preview-time");
    expect(conversation?.lastMessageAt).toBe(OLD_ENOUGH);
    expect(conversation?.lastMessageDirection).toBe("in");
  });

  it("still escalates when a system note (e.g. an assignment note) landed after the customer's unanswered message", async () => {
    const { prisma } = await import("../lib/prisma");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await seedConversation({ id: "conv-sla-note-after", assignee: "بدون موظف", lastDirection: "in" });
    await prisma.message.create({
      data: {
        id: "note-after-inbound",
        conversationId: "conv-sla-note-after",
        direction: "note",
        text: "تم إسناد هذه المحادثة إلى موظف تلقائيًا بواسطة النظام.",
        time: "00:05",
        createdAt: new Date(Date.now() - 39 * 60000).toISOString(),
        sourceType: "system_assignment"
      }
    });

    const result = await escalateUnansweredConversations();
    expect(result.escalated).toBeGreaterThanOrEqual(1);

    const conversation = await prisma.conversation.findUnique({ where: { id: "conv-sla-note-after" } });
    expect(conversation?.escalatedForMessageId).toBe("msg-conv-sla-note-after");
  });

  it("does not escalate while the owner has switched escalation off, and resumes when it is switched back on", async () => {
    const { prisma } = await import("../lib/prisma");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await seedConversation({ id: "conv-sla-switch", assignee: "بدون موظف", lastDirection: "in" });
    const now = new Date().toISOString();
    await prisma.tenantPreference.upsert({ where: { tenantId }, update: { escalationEnabled: 0, updatedAt: now }, create: { tenantId, escalationEnabled: 0, updatedAt: now } });

    await escalateUnansweredConversations();
    expect((await prisma.conversation.findUnique({ where: { id: "conv-sla-switch" } }))?.escalatedForMessageId ?? "").toBe("");
    expect(await prisma.message.count({ where: { conversationId: "conv-sla-switch", sourceType: "system_escalation" } })).toBe(0);

    await prisma.tenantPreference.update({ where: { tenantId }, data: { escalationEnabled: 1 } });
    await escalateUnansweredConversations();
    expect((await prisma.conversation.findUnique({ where: { id: "conv-sla-switch" } }))?.escalatedForMessageId).toBe("msg-conv-sla-switch");
  });

  it("never escalates an email conversation, however long it waits", async () => {
    const { prisma } = await import("../lib/prisma");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await seedConversation({ id: "conv-sla-email", assignee: "بدون موظف", lastDirection: "in", channel: "email", lastActivityAt: new Date(Date.now() - 5 * 3600_000).toISOString() });

    await escalateUnansweredConversations();

    const conversation = await prisma.conversation.findUnique({ where: { id: "conv-sla-email" } });
    expect(conversation?.escalatedForMessageId ?? "").toBe("");
    expect(await prisma.message.count({ where: { conversationId: "conv-sla-email", sourceType: "system_escalation" } })).toBe(0);
  });

  it("does not escalate a conversation the agent already replied to (last message is outbound)", async () => {
    const { prisma } = await import("../lib/prisma");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await seedConversation({ id: "conv-sla-replied", assignee: "بدون موظف", lastDirection: "out" });

    await escalateUnansweredConversations();

    const conversation = await prisma.conversation.findUnique({ where: { id: "conv-sla-replied" } });
    expect(conversation?.escalatedForMessageId).toBe("");
  });

  it("does not re-escalate the same unanswered message on a later run", async () => {
    const { prisma } = await import("../lib/prisma");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await seedConversation({ id: "conv-sla-dedup", assignee: "بدون موظف", lastDirection: "in" });

    await escalateUnansweredConversations();
    await escalateUnansweredConversations();

    const messages = await prisma.message.findMany({ where: { conversationId: "conv-sla-dedup", sourceType: "system_escalation" } });
    expect(messages).toHaveLength(1);
  });

  it("does not escalate a conversation still within the SLA window", async () => {
    const { prisma } = await import("../lib/prisma");
    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await seedConversation({ id: "conv-sla-fresh", assignee: "بدون موظف", lastDirection: "in", lastActivityAt: new Date().toISOString() });

    await escalateUnansweredConversations();

    const conversation = await prisma.conversation.findUnique({ where: { id: "conv-sla-fresh" } });
    expect(conversation?.escalatedForMessageId).toBe("");
  });

  it("resolves the assignee's team lead as an escalation target", async () => {
    const { prisma } = await import("../lib/prisma");
    const { findEscalationTargets } = await import("../lib/response-sla");

    await prisma.userAccount.create({
      data: { id: "user-sla-owner", name: "المالك", email: "owner-sla@test.sa", passwordHash: "x", role: "مالك الحساب", tenantId, createdAt: new Date().toISOString() }
    });
    await prisma.employee.create({ data: { id: "emp-sla-lead", name: "المشرف القائد", role: "مشرف", status: "متصل", permissions: "", email: "lead-sla@test.sa", initial: "م", tenantId, userId: "user-sla-lead" } });
    await prisma.employee.create({ data: { id: "emp-sla-agent", name: "موظف الدعم", role: "موظف دعم", status: "متصل", permissions: "", email: "agent-sla@test.sa", initial: "و", tenantId } });
    await prisma.team.create({ data: { id: "team-sla", tenantId, name: "فريق الدعم", lead: "المشرف القائد", routing: "تلقائي بالتساوي" } });
    await prisma.teamMember.create({ data: { teamId: "team-sla", employeeId: "emp-sla-agent" } });

    const targets = await findEscalationTargets(tenantId, "موظف الدعم");
    expect(targets).toEqual(expect.arrayContaining(["user-sla-owner", "user-sla-lead"]));
    expect(targets).toHaveLength(2);

    // A second supervisor of the same team is alerted too.
    await prisma.employee.create({ data: { id: "emp-sla-lead-2", name: "المشرف الثاني", role: "مشرف", status: "متصل", permissions: "", email: "lead2-sla@test.sa", initial: "م", tenantId, userId: "user-sla-lead-2" } });
    await prisma.team.update({ where: { id: "team-sla" }, data: { coLeads: JSON.stringify(["المشرف الثاني"]) } });
    expect((await findEscalationTargets(tenantId, "موظف الدعم")).sort()).toEqual(["user-sla-lead", "user-sla-lead-2", "user-sla-owner"]);
  });

  it("honors a tenant's custom escalation threshold (shorter than the 30-minute default)", async () => {
    const customTenantId = "tenant-response-sla-short";
    const { prisma } = await import("../lib/prisma");
    await prisma.tenantPreference.create({
      data: { tenantId: customTenantId, escalationMinutes: 10, updatedAt: new Date().toISOString() }
    });
    const fifteenMinutesAgo = new Date(Date.now() - 15 * 60000).toISOString();
    await seedConversation({ id: "conv-sla-custom-short", assignee: "بدون موظف", lastDirection: "in", lastActivityAt: fifteenMinutesAgo });
    // Seeded via seedConversation() with the default tenantId constant -
    // re-point this one row at the custom tenant for this test only.
    // Customer first - a conversation may not point at another tenant's customer, even briefly.
    await prisma.customer.update({ where: { id: "cust-conv-sla-custom-short" }, data: { tenantId: customTenantId } });
    await prisma.conversation.update({ where: { id: "conv-sla-custom-short" }, data: { tenantId: customTenantId } });

    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await escalateUnansweredConversations();

    const conversation = await prisma.conversation.findUnique({ where: { id: "conv-sla-custom-short" } });
    // 15 minutes overdue already exceeds this tenant's 10-minute threshold,
    // even though it's well under the 30-minute default other tenants use.
    expect(conversation?.escalatedForMessageId).toBe("msg-conv-sla-custom-short");

    const messages = await prisma.message.findMany({ where: { conversationId: "conv-sla-custom-short", sourceType: "system_escalation" } });
    expect(messages[0].text).toContain("تم تصعيد هذه المحادثة تلقائيًا لعدم الرد خلال 10 دقيقة");
  });

  it("honors a tenant's custom escalation threshold (longer than the 30-minute default)", async () => {
    const customTenantId = "tenant-response-sla-long";
    const { prisma } = await import("../lib/prisma");
    await prisma.tenantPreference.create({
      data: { tenantId: customTenantId, escalationMinutes: 90, updatedAt: new Date().toISOString() }
    });
    await seedConversation({ id: "conv-sla-custom-long", assignee: "بدون موظف", lastDirection: "in" });
    // seedConversation()'s OLD_ENOUGH is 40 minutes ago - past the 30-minute
    // default, but still well under this tenant's configured 90 minutes.
    // Customer first - a conversation may not point at another tenant's customer, even briefly.
    await prisma.customer.update({ where: { id: "cust-conv-sla-custom-long" }, data: { tenantId: customTenantId } });
    await prisma.conversation.update({ where: { id: "conv-sla-custom-long" }, data: { tenantId: customTenantId } });

    const { escalateUnansweredConversations } = await import("../lib/response-sla");
    await escalateUnansweredConversations();

    const conversation = await prisma.conversation.findUnique({ where: { id: "conv-sla-custom-long" } });
    expect(conversation?.escalatedForMessageId).toBe("");
  });

  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
  async function addMessage(conversationId: string, id: string, direction: "in" | "out", text: string, ago: number, author = "", deliveryStatus = "") {
    const { prisma } = await import("../lib/prisma");
    await prisma.message.create({ data: { id, conversationId, direction, text, time: "00:00", createdAt: minutesAgo(ago), author, deliveryStatus } });
    await prisma.conversation.update({ where: { id: conversationId }, data: { lastActivityAt: minutesAgo(ago) } });
  }
  const escalatedFor = async (id: string) => (await (await import("../lib/prisma")).prisma.conversation.findUnique({ where: { id } }))?.escalatedForMessageId;
  const run = async () => (await import("../lib/response-sla")).escalateUnansweredConversations();

  it("counts the wait from the customer's last message, using the workspace's own duration", async () => {
    const { prisma } = await import("../lib/prisma");
    const id = "conv-sla-last-message";
    await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
    await addMessage(id, "last-2", "in", "وينكم؟", 3);
    await prisma.tenantPreference.upsert({ where: { tenantId }, update: { escalationMinutes: 5 }, create: { tenantId, escalationMinutes: 5, updatedAt: minutesAgo(0) } });

    await run();
    expect(await escalatedFor(id)).toBe("");

    await prisma.message.update({ where: { id: "last-2" }, data: { createdAt: minutesAgo(6) } });
    await run();
    expect(await escalatedFor(id)).toBe("last-2");
    await prisma.tenantPreference.update({ where: { tenantId }, data: { escalationMinutes: 30 } });
  });

  it("does not take the bot, the off-hours notice or a failed send as a reply, and does take a person's", async () => {
    const cases: Array<[string, string, string]> = [["bot", "الرد الآلي", ""], ["offhours", "رد آلي - خارج أوقات الدوام", ""], ["failed", "سارة", "failed"], ["person", "سارة", "sent"]];
    for (const [name, author, status] of cases) {
      const id = `conv-sla-${name}`;
      await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
      await addMessage(id, `out-${name}`, "out", "تم استلام رسالتك", 35, author, status);
    }

    await run();

    for (const name of ["bot", "offhours", "failed"]) expect(await escalatedFor(`conv-sla-${name}`)).toBe(`msg-conv-sla-${name}`);
    expect(await escalatedFor("conv-sla-person")).toBe("");
  });

  it("leaves a closing message alone even when an automatic notice followed it", async () => {
    const id = "conv-sla-thanks-then-notice";
    await seedConversation({ id, assignee: "بدون موظف", lastDirection: "out" });
    await addMessage(id, "thanks", "in", "شكرا", 38);
    await addMessage(id, "notice", "out", "نحن الآن خارج أوقات الدوام", 37, "رد آلي - خارج أوقات الدوام");

    await run();

    expect(await escalatedFor(id)).toBe("");
  });

  it("stays in the escalated list when the customer writes again, until a person replies", async () => {
    const { getConversations } = await import("../lib/database");
    const id = "conv-sla-keeps-flag";
    await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
    await run();
    const listed = async () => Boolean((await getConversations(tenantId)).find((item) => item.id === id)?.isEscalated);

    await addMessage(id, "again", "in", "؟", 0);
    expect(await listed()).toBe(true);
    await addMessage(id, "answer", "out", "أبشر", 0, "سارة");
    expect(await listed()).toBe(false);
  });

  it("checks every waiting conversation, however many older ones are still open", async () => {
    const crowded = "tenant-sla-crowded";
    const { prisma } = await import("../lib/prisma");
    const old = minutesAgo(600);
    const ids = Array.from({ length: 230 }, (_, index) => `crowd-${String(index).padStart(3, "0")}`);
    await prisma.customer.createMany({ data: ids.map((id) => ({ id: `cust-${id}`, name: "عميل", phone: "966500000000", initial: "ع", tenantId: crowded })) });
    await prisma.conversation.createMany({ data: ids.map((id) => ({ id, customerId: `cust-${id}`, channel: "whatsapp", lastMessage: "x", status: "assigned", assignee: "بدون موظف", lastActivityAt: old, tenantId: crowded })) });
    // The first 150 were answered long ago and never closed; the other 80 are still waiting.
    await prisma.message.createMany({ data: ids.map((id) => ({ id: `q-${id}`, conversationId: id, direction: "in", text: "سؤال؟", time: "00:00", createdAt: old })) });
    await prisma.message.createMany({ data: ids.slice(0, 150).map((id) => ({ id: `a-${id}`, conversationId: id, direction: "out", text: "رد", author: "سارة", time: "00:00", createdAt: minutesAgo(590) })) });

    await run();

    expect(await prisma.conversation.count({ where: { tenantId: crowded, escalatedForMessageId: { not: "" } } })).toBe(80);
  });

  it("checks every workspace, not only the first fifty", async () => {
    const { prisma } = await import("../lib/prisma");
    for (let index = 0; index < 60; index += 1) {
      const id = `many-${index}`;
      await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
      await prisma.customer.update({ where: { id: `cust-${id}` }, data: { tenantId: `tenant-many-${index}` } });
      await prisma.conversation.update({ where: { id }, data: { tenantId: `tenant-many-${index}` } });
    }

    await run();

    expect(await prisma.conversation.count({ where: { tenantId: { startsWith: "tenant-many-" }, escalatedForMessageId: { not: "" } } })).toBe(60);
  });

  it("finds every conversation still waiting, whatever came after the customer's message, and no other", async () => {
    const { prisma } = await import("../lib/prisma");
    // [name, expected message, escalatedForMessageId, status, what came after the first question]
    type Later = { direction: string; text?: string; author?: string; deliveryStatus?: string };
    const cases: Array<[string, string, string, string, Later[]]> = [
      ["bot-spaces", "q", "", "assigned", [{ direction: "out", author: " الأتمتة " }]],
      ["note", "q", "", "assigned", [{ direction: "note", author: "سارة" }]],
      ["failed", "q", "", "assigned", [{ direction: "out", author: "سارة", deliveryStatus: "failed" }]],
      ["app-reply", "", "", "assigned", [{ direction: "out", author: "" }]],
      ["answered-then-asked", "l1", "", "assigned", [{ direction: "out", author: "سارة" }, { direction: "in" }]],
      ["alerted", "q", "q", "assigned", [{ direction: "out", author: "الرد الآلي" }]],
      ["alerted-then-asked", "l0", "q", "assigned", [{ direction: "in" }]],
      ["dismissed", "dismissed:q", "dismissed:q", "assigned", [{ direction: "note" }]],
      ["dismissed-then-asked", "l0", "dismissed:q", "assigned", [{ direction: "in" }]],
      ["dismissed-then-thanks", "dismissed:q", "dismissed:q", "assigned", [{ direction: "in", text: "شكرا" }]],
      ["closed", "", "", "closed", []]
    ];
    const real = (name: string, value: string) => value.replace(/(q|l\d)$/, `$1-cand-${name}`);
    for (const [name, , marker, status, later] of cases) {
      const id = `cand-${name}`;
      await prisma.customer.create({ data: { id, name: "عميل", phone: "966500000000", initial: "ع", tenantId } });
      await prisma.conversation.create({ data: { id, customerId: id, channel: "whatsapp", lastMessage: "x", status, assignee: "بدون موظف", tenantId, escalatedForMessageId: real(name, marker) } });
      await prisma.message.create({ data: { id: `q-${id}`, conversationId: id, direction: "in", text: "كم السعر؟", time: "00:00", createdAt: minutesAgo(50) } });
      for (const [index, message] of later.entries()) await prisma.message.create({ data: { text: "رسالة", ...message, id: `l${index}-${id}`, conversationId: id, time: "00:00", createdAt: minutesAgo(45 - index) } });
    }

    // Two runs at the same moment raise each alert once.
    await Promise.all([run(), run()]);

    for (const [name, expected] of cases) expect([name, await escalatedFor(`cand-${name}`)]).toEqual([name, real(name, expected)]);
    const notes = await prisma.message.groupBy({ by: ["conversationId"], where: { conversationId: { startsWith: "cand-" }, sourceType: "system_escalation" }, _count: true });
    expect(notes.map((row) => [row.conversationId.slice(5), row._count]).sort()).toEqual(["alerted-then-asked", "answered-then-asked", "bot-spaces", "dismissed-then-asked", "failed", "note"].map((name) => [name, 1]));
  });

  it("leaves messages older than the window alone", async () => {
    const { escalationWindowStart } = await import("../lib/response-sla");
    const id = "conv-sla-ancient";
    await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in", lastActivityAt: new Date(Date.parse(escalationWindowStart()) - 60_000).toISOString() });

    await run();

    expect(await escalatedFor(id)).toBe("");
    // At the start only the day before the fix; later, the last seven days.
    expect(escalationWindowStart(Date.parse("2026-12-01T09:00:00.000Z"))).toBe("2026-11-30T09:00:00.000Z");
    expect(escalationWindowStart(Date.parse("2026-12-20T00:00:00.000Z"))).toBe("2026-12-13T00:00:00.000Z");
  });

  it("leaves a chat the AI agent is handling, and escalates it once the AI hands over or does not answer", async () => {
    const { prisma } = await import("../lib/prisma");
    const { conversationsWithActiveAi } = await import("../lib/crm-ai");
    await conversationsWithActiveAi(tenantId); // creates the AI agent's table
    const cases: Array<[string, number, string | null, string]> = [
      ["answering", 1, "الرد الآلي", "sent"], ["handed-over", 0, "الرد الآلي", "sent"], ["silent", 1, null, ""],
      ["send-failed", 1, "الرد الآلي", "failed"], ["only-notice", 1, "رد آلي - خارج أوقات الدوام", "sent"]
    ];
    for (const [name, active, author, status] of cases) {
      const id = `conv-sla-ai-${name}`;
      await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
      if (author) await addMessage(id, `ai-${name}`, "out", "أهلًا، وش المساحة المناسبة لك؟", 39, author, status);
      const now = minutesAgo(40);
      await prisma.$executeRaw`INSERT INTO crm_ai_threads (conversation_id, tenant_id, employee, active, started_at, updated_at) VALUES (${id}, ${tenantId}, '', ${active}, ${now}, ${now})`;
    }

    await run();

    expect(await escalatedFor("conv-sla-ai-answering")).toBe("");
    for (const name of ["handed-over", "silent", "send-failed", "only-notice"]) expect(await escalatedFor(`conv-sla-ai-${name}`)).toBe(`msg-conv-sla-ai-${name}`);
  });

  it("leaves a chat waiting on the bot's AI step, but not one waiting on an ordinary menu", async () => {
    const { prisma } = await import("../lib/prisma");
    for (const [name, type] of [["ai-step", "رد AI تلقائي"], ["menu", "إرسال قائمة قصيرة"]]) {
      const id = `conv-sla-${name}`;
      await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
      await addMessage(id, `reply-${name}`, "out", "تفضل", 39, "الرد الآلي");
      await prisma.botNode.create({ data: { id: `node-${name}`, tenantId, type, title: name, content: "{}", createdAt: minutesAgo(0) } });
      await prisma.conversation.update({ where: { id }, data: { botWaitingNodeId: `node-${name}` } });
    }

    await run();

    expect(await escalatedFor("conv-sla-ai-step")).toBe("");
    expect(await escalatedFor("conv-sla-menu")).toBe("msg-conv-sla-menu");
  });

  const flagged = async (id: string) => Boolean((await (await import("../lib/database")).getConversations(tenantId)).find((item) => item.id === id)?.isEscalated);

  it("keeps a closed conversation on the escalated list until someone removes it", async () => {
    const { prisma } = await import("../lib/prisma");
    const { dismissEscalation } = await import("../lib/conversation-escalation");
    const id = "conv-sla-closed";
    await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
    await run();
    await prisma.conversation.update({ where: { id }, data: { status: "closed" } });
    expect(await flagged(id)).toBe(true);
    expect(await dismissEscalation({ tenantId, conversationId: id, by: "المالك" })).toBe(true);
    expect(await flagged(id)).toBe(false);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id } })).status).toBe("closed");
  });

  it("removes an alert by hand without replying, and raises it again only for a newer message that needs an answer", async () => {
    const { prisma } = await import("../lib/prisma");
    const { dismissEscalation } = await import("../lib/conversation-escalation");
    const id = "conv-sla-dismiss";
    await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
    await run();
    const before = await prisma.conversation.findUniqueOrThrow({ where: { id } });

    expect(await dismissEscalation({ tenantId: "tenant-other", conversationId: id, by: "غريب" })).toBe(false);
    expect(await dismissEscalation({ tenantId, conversationId: id, by: "المالك", assignees: ["موظف آخر"] })).toBe(false);
    expect(await dismissEscalation({ tenantId, conversationId: id, by: "المالك" })).toBe(true);
    expect(await dismissEscalation({ tenantId, conversationId: id, by: "المالك" })).toBe(false);
    const after = await prisma.conversation.findUniqueOrThrow({ where: { id } });
    // Nothing else about the conversation changes, and nothing is sent.
    expect([after.status, after.unread, after.lastActivityAt]).toEqual([before.status, before.unread, before.lastActivityAt]);
    expect(await prisma.message.count({ where: { conversationId: id, direction: "out" } })).toBe(0);
    expect((await prisma.message.findFirstOrThrow({ where: { conversationId: id, sourceType: "system_escalation_dismissed" } })).text).toContain("المالك");
    expect(await flagged(id)).toBe(false);
    await run();
    expect(await flagged(id)).toBe(false);

    // A thank-you afterwards does not bring the old question back.
    await addMessage(id, "dismiss-thanks", "in", "شكرا", 38);
    await run();
    expect(await flagged(id)).toBe(false);
    await addMessage(id, "dismiss-again", "in", "متى تردون؟", 35);
    await run();
    expect(await escalatedFor(id)).toBe("dismiss-again");
    expect(await flagged(id)).toBe(true);
  });

  it("lets only the owner or a supervisor remove an alert", async () => {
    const id = "conv-sla-dismiss-role";
    await seedConversation({ id, assignee: "بدون موظف", lastDirection: "in" });
    await run();
    const session = { id: "u", name: "موظف", email: "agent-role@x.sa", role: "موظف دعم", tenantId };
    vi.doMock("../lib/auth", () => ({ getCurrentUser: async () => session }));
    const { DELETE } = await import("../app/api/conversations/escalation/route");
    const { NextRequest } = await import("next/server");
    const call = () => DELETE(new NextRequest("http://localhost/api/conversations/escalation", { method: "DELETE", body: JSON.stringify({ ids: [id] }) }));
    expect((await call()).status).toBe(403);
    expect(await flagged(id)).toBe(true);
    session.role = "مالك الحساب";
    expect(((await (await call()).json()) as { data: { removed: number } }).data.removed).toBe(1);
    expect(await flagged(id)).toBe(false);
    vi.doUnmock("../lib/auth");
  });
});


describe("reminding the assigned employee", () => {
  it("writes the reminder inside the conversation once, and refuses what cannot be reminded", async () => {
    const { prisma } = await import("../lib/prisma");
    const { nudgeAssignee } = await import("../lib/conversation-nudge");
    const owner = { id: "user-nudge-owner", name: "المالك", role: "مالك الحساب" };
    const id = "conv-sla-nudge";
    await seedConversation({ id, assignee: "سارة التنبيه", lastDirection: "in" });
    const send = (assignees?: string[]) => nudgeAssignee({ tenantId, conversationId: id, by: owner, assignees });

    expect(await send()).toEqual({ ok: false, reason: "not_escalated" });
    await prisma.conversation.update({ where: { id }, data: { escalatedForMessageId: `msg-${id}` } });
    expect(await send(["موظف آخر"])).toEqual({ ok: false, reason: "not_found" });
    expect(await send()).toEqual({ ok: false, reason: "no_account" });

    await prisma.employee.create({ data: { id: "emp-nudge", tenantId, name: "سارة التنبيه", initial: "س", email: "nudge@example.test", role: "موظف", status: "نشط", permissions: "محادثات", userId: "user-nudge-employee" } });
    expect(await send()).toEqual({ ok: true, employee: "سارة التنبيه", devices: 0 });
    expect(await send()).toEqual({ ok: false, reason: "too_soon" });
    const notes = await prisma.message.findMany({ where: { conversationId: id, sourceType: "system_nudge" } });
    expect(notes).toHaveLength(1);
    expect(notes[0].direction).toBe("note");
    expect(notes[0].text).toContain("سارة التنبيه");
    // The reminder is no reply: the conversation stays on the escalated list.
    const { getConversations } = await import("../lib/database");
    expect((await getConversations(tenantId)).find((item) => item.id === id)?.isEscalated).toBe(true);
  });
});
