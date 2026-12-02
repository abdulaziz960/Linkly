import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-clinic-flow.db");

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

const TENANT = "tenant-clinic-flow";

/** A website chat is used so that nothing is sent to an outside service: replies land in the conversation. */
async function setup(id: string) {
  const { prisma } = await import("../lib/prisma");
  const { saveClinicSettings, saveDoctor, listDoctors } = await import("../lib/clinic");
  await saveClinicSettings(TENANT, { enabled: true });
  if (!(await listDoctors(TENANT)).length) await saveDoctor(TENANT, { name: "د. أحمد", specialty: "أسنان", workDays: [0, 1, 2, 3, 4, 5, 6], periods: [{ start: "00:00", end: "23:30" }], slotMinutes: 30 });
  const now = new Date().toISOString();
  const customerId = `cust-${id}`;
  await prisma.customer.create({ data: { id: customerId, tenantId: TENANT, name: "سارة", phone: `96650000${id.length}${id.charCodeAt(0)}`, initial: "س" } });
  await prisma.conversation.create({ data: { id, tenantId: TENANT, customerId, channel: "website", status: "closed", assignee: "بدون موظف", lastMessage: "", lastActivityAt: now } });
  return prisma;
}

async function say(conversationId: string, incomingText: string, replyId?: string) {
  const { prisma } = await import("../lib/prisma");
  const { runChannelBot } = await import("../lib/bot-engine");
  const stamp = new Date().toISOString();
  await prisma.message.create({ data: { id: `in-${Math.random().toString(36).slice(2)}`, conversationId, direction: "in", text: incomingText || "-", time: "", createdAt: stamp, author: "" } as never });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await runChannelBot("website", { tenantId: TENANT, conversationId, recipientId: conversationId, incomingText, replyId });
  await new Promise((resolve) => setTimeout(resolve, 5));
}

async function replies(conversationId: string) {
  const { prisma } = await import("../lib/prisma");
  return (await prisma.message.findMany({ where: { conversationId, direction: "out" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((message) => message.text);
}

describe("the booking step inside an auto-reply flow", () => {
  it("books from the flow and then runs the connected step", async () => {
    const prisma = await setup("conv-flow");
    const { saveBotNodes, setBotEnabled } = await import("../lib/bot-engine");
    const { listAppointments, addDays } = await import("../lib/clinic");
    const { todayInRiyadh } = await import("../lib/crm-visits");
    await saveBotNodes(TENANT, "website", [
      { id: "book", type: "حجز موعد", title: "الحجز", content: { kind: "booking", text: "أهلًا", next: "bye" } },
      { id: "bye", type: "إغلاق المحادثة", title: "الختام", content: { kind: "close", text: "في أمان الله" } }
    ]);
    await setBotEnabled(TENANT, "website", true);

    await say("conv-flow", "السلام عليكم");
    expect((await replies("conv-flow")).at(-1)).toContain("اختر اليوم");
    expect((await prisma.conversation.findUnique({ where: { id: "conv-flow" } }))!.botWaitingNodeId).not.toBe("");

    // Tomorrow is picked by its date: after the last slot of the day, today drops off the list and its number moves.
    const tomorrow = addDays(todayInRiyadh(), 1);
    await say("conv-flow", "", `cl_day:${tomorrow}`);
    await say("conv-flow", "1"); // first free time
    await say("conv-flow", "تأكيد الحجز");
    const sent = await replies("conv-flow");
    expect(sent.at(-2)).toContain("✅ تم حجز موعدك");
    expect(sent.at(-1)).toBe("في أمان الله");
    expect(await listAppointments(TENANT, { from: tomorrow, to: tomorrow })).toMatchObject([{ customerName: "سارة", time: "00:00", conversationId: "conv-flow" }]);
    expect((await prisma.conversation.findUnique({ where: { id: "conv-flow" } }))!.botWaitingNodeId).toBe("");
  });

  it("hands the chat to the team when the customer asks for a person", async () => {
    const prisma = await setup("conv-agent");
    await say("conv-agent", "مرحبا");
    await say("conv-agent", "التحدث مع موظف");
    expect((await replies("conv-agent")).at(-1)).toContain("تم تحويلك");
    expect(await prisma.conversation.findUnique({ where: { id: "conv-agent" } })).toMatchObject({ status: "unassigned", botWaitingNodeId: "" });
  });

  it("answers a reminder button without any flow running, then moves the appointment", async () => {
    const prisma = await setup("conv-remind");
    const { setBotEnabled } = await import("../lib/bot-engine");
    const { listDoctors, bookAppointment, getAppointment, addDays } = await import("../lib/clinic");
    const { todayInRiyadh } = await import("../lib/crm-visits");
    await setBotEnabled(TENANT, "website", false);
    const [doctor] = await listDoctors(TENANT);
    const inThree = addDays(todayInRiyadh(), 3);
    const booked = await bookAppointment({ tenantId: TENANT, doctorId: doctor.id, date: inThree, time: "10:00", patientName: "سارة", patientPhone: "966500000000", conversationId: "conv-remind", bookedBy: "موظف" });
    if (!booked.ok) throw new Error(booked.message);

    await say("conv-remind", "تغيير الموعد", `cl_re:${booked.visit.id}`);
    expect((await replies("conv-remind")).at(-1)).toContain("اختر اليوم");
    expect((await prisma.conversation.findUnique({ where: { id: "conv-remind" } }))!.botWaitingNodeId).toBe("__clinic__");
    await say("conv-remind", "", `cl_day:${inThree}`);
    await say("conv-remind", "", "cl_t:11:00");
    await say("conv-remind", "تأكيد النقل");
    expect(await getAppointment(TENANT, booked.visit.id)).toMatchObject({ time: "11:00" });
    expect((await prisma.conversation.findUnique({ where: { id: "conv-remind" } }))!.botWaitingNodeId).toBe("");
  });
});
