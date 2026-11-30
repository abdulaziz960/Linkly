import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-clinic.db");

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

// Riyadh noon on Tuesday 2026-11-10; 2026-11-12 is a Thursday.
const NOW = new Date("2026-11-10T09:00:00Z");
const THURSDAY = "2026-11-12";
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6];

async function clinic(tenantId: string, doctor: Record<string, unknown> = {}) {
  const { saveClinicSettings, saveDoctor } = await import("../lib/clinic");
  await saveClinicSettings(tenantId, { enabled: true });
  const saved = await saveDoctor(tenantId, { name: "د. أحمد", specialty: "أسنان", workDays: ALL_WEEK, periods: [{ start: "16:00", end: "18:00" }], slotMinutes: 30, ...doctor });
  if (!saved.ok) throw new Error(saved.error);
  return saved.doctor;
}
const book = async (tenantId: string, doctorId: string, overrides: Record<string, unknown> = {}) => {
  const { bookAppointment } = await import("../lib/clinic");
  return bookAppointment({ tenantId, doctorId, date: THURSDAY, time: "16:00", patientName: "مراجع", patientPhone: "966501112233", bookedBy: "موظف", now: NOW, ...overrides } as never);
};

describe("clinic doctors and slots", () => {
  it("is off until switched on, and validates a doctor's hours", async () => {
    const { getClinicSettings, saveDoctor, saveClinicSettings } = await import("../lib/clinic");
    expect(await getClinicSettings("c-0")).toEqual({ enabled: false, bookingDays: 14 });
    expect(await saveClinicSettings("c-0", { bookingDays: 90 })).toMatchObject({ ok: false });
    const base = { name: "د. نورة", specialty: "جلدية", workDays: [0], slotMinutes: 30 };
    expect(await saveDoctor("c-0", { ...base, periods: [] })).toMatchObject({ ok: false });
    expect(await saveDoctor("c-0", { ...base, periods: [{ start: "18:00", end: "17:00" }] })).toMatchObject({ ok: false });
    expect(await saveDoctor("c-0", { ...base, periods: [{ start: "09:00", end: "13:00" }, { start: "12:00", end: "15:00" }] })).toMatchObject({ ok: false });
    expect(await saveDoctor("c-0", { ...base, periods: [{ start: "09:00", end: "12:00" }], slotMinutes: 7 })).toMatchObject({ ok: false });
    expect(await saveDoctor("c-0", { ...base, workDays: [], periods: [{ start: "09:00", end: "12:00" }] })).toMatchObject({ ok: false });
  });

  it("builds slots from the working days, both shifts and days away", async () => {
    const { setTimeOff, getDoctor, slotsOfDay } = await import("../lib/clinic");
    const doctor = await clinic("c-1", { workDays: [4], periods: [{ start: "09:00", end: "10:00" }, { start: "16:00", end: "16:50" }] });
    expect(slotsOfDay(doctor, THURSDAY)).toEqual(["09:00", "09:30", "16:00"]);
    expect(slotsOfDay(doctor, "2026-11-13")).toEqual([]);
    // Days away are kept from today on, so a far-off Thursday is used here.
    expect(await setTimeOff("c-1", doctor.id, "2099-01-01", true)).toEqual({ ok: true, booked: 0 });
    expect(slotsOfDay((await getDoctor("c-1", doctor.id))!, "2099-01-01")).toEqual([]);
  });

  it("keeps one workspace's doctors away from another", async () => {
    const { listDoctors } = await import("../lib/clinic");
    const doctor = await clinic("c-2");
    await clinic("c-3");
    expect(await listDoctors("c-3")).toHaveLength(1);
    expect(await book("c-3", doctor.id)).toMatchObject({ ok: false, reason: "no_doctor" });
  });
});

describe("clinic branches", () => {
  it("are the clinic's own, keep their doctors through a rename, and are not deleted under them", async () => {
    const clinicLib = await import("../lib/clinic");
    const { listBranches } = await import("../lib/branches");
    await clinic("c-br1");
    expect(await clinicLib.saveClinicBranch("c-br1", { name: " " })).toMatchObject({ ok: false });
    expect(await clinicLib.saveClinicBranch("c-br1", { name: "العليا", mapUrl: "javascript:alert(1)" })).toMatchObject({ ok: false });
    const saved = await clinicLib.saveClinicBranch("c-br1", { name: "فرع العليا", mapUrl: "https://maps.app.goo.gl/abc" });
    if (!saved.ok) throw new Error(saved.error);
    expect(await clinicLib.saveClinicBranch("c-br1", { name: "فرع العليا" })).toMatchObject({ ok: false });
    // Nothing appears among the shop's branches, and another workspace sees nothing.
    expect(await listBranches("c-br1")).toEqual([]);
    expect(await clinicLib.listClinicBranches("c-br2")).toEqual([]);
    expect(await clinicLib.saveClinicBranch("c-br2", { name: "سرقة" }, saved.branch.id)).toMatchObject({ ok: false });

    const doctor = await clinic("c-br1", { name: "د. فرع", branchName: "فرع العليا" });
    expect(await clinicLib.saveClinicBranch("c-br1", { name: "فرع العليا الجديد" }, saved.branch.id)).toMatchObject({ ok: true, branch: { doctors: 1 } });
    expect((await clinicLib.getDoctor("c-br1", doctor.id))!.branchName).toBe("فرع العليا الجديد");
    expect(await clinicLib.deleteClinicBranch("c-br1", saved.branch.id)).toMatchObject({ ok: false });
    await clinicLib.saveDoctor("c-br1", { ...doctor, branchName: "" }, doctor.id);
    expect(await clinicLib.deleteClinicBranch("c-br1", saved.branch.id)).toEqual({ ok: true });
  });
});

describe("clinic booking", () => {
  it("refuses a time outside the hours, in the past, or already held", async () => {
    const doctor = await clinic("c-b1");
    expect(await book("c-b1", doctor.id, { time: "15:00" })).toMatchObject({ ok: false, reason: "not_a_slot" });
    expect(await book("c-b1", doctor.id, { date: "2026-11-09" })).toMatchObject({ ok: false, reason: "past" });
    expect(await book("c-b1", doctor.id, { patientName: "", patientPhone: "" })).toMatchObject({ ok: false, reason: "no_patient" });
    expect(await book("c-b1", doctor.id)).toMatchObject({ ok: true, visit: { doctorName: "د. أحمد", duration: 30, status: "محجوز" } });
    expect(await book("c-b1", doctor.id, { patientName: "آخر", patientPhone: "966500000009" })).toMatchObject({ ok: false, reason: "taken" });
  });

  it("never lets two patients take the same time, even at once", async () => {
    const doctor = await clinic("c-b2");
    const results = await Promise.all([1, 2, 3, 4, 5].map((n) => book("c-b2", doctor.id, { patientName: `مراجع ${n}`, patientPhone: `96650000001${n}` })));
    expect(results.filter((result) => result.ok)).toHaveLength(1);
  });

  it("blocks a partial overlap after the appointment length changed", async () => {
    const { saveDoctor, freeSlots } = await import("../lib/clinic");
    const doctor = await clinic("c-b3");
    expect(await book("c-b3", doctor.id, { time: "16:30" })).toMatchObject({ ok: true });
    const changed = await saveDoctor("c-b3", { ...doctor, slotMinutes: 20 }, doctor.id);
    if (!changed.ok) throw new Error(changed.error);
    // 16:20-16:40 and 16:40-17:00 both cross the 16:30-17:00 appointment.
    expect(await freeSlots("c-b3", changed.doctor, THURSDAY, NOW)).toEqual(["16:00", "17:00", "17:20", "17:40"]);
    expect(await book("c-b3", doctor.id, { time: "16:20", patientPhone: "966500000020" })).toMatchObject({ ok: false, reason: "taken" });
  });

  it("lets a parent book children at one time with two doctors, but not the same patient twice", async () => {
    const first = await clinic("c-b4");
    const second = await clinic("c-b4", { name: "د. خالد" });
    expect(await book("c-b4", first.id)).toMatchObject({ ok: true });
    expect(await book("c-b4", second.id)).toMatchObject({ ok: false, reason: "patient_busy" });
    expect(await book("c-b4", second.id, { patientName: "ابن المراجع" })).toMatchObject({ ok: true });
  });

  it("moves an appointment, freeing the old time only when the new one is taken", async () => {
    const { moveAppointment, freeSlots } = await import("../lib/clinic");
    const doctor = await clinic("c-b5");
    const first = await book("c-b5", doctor.id);
    await book("c-b5", doctor.id, { time: "17:00", patientName: "آخر", patientPhone: "966500000030" });
    if (!first.ok) throw new Error("not booked");
    const base = { tenantId: "c-b5", visitId: first.visit.id, doctorId: doctor.id, date: THURSDAY, actor: "موظف", now: NOW };
    expect(await moveAppointment({ ...base, time: "17:00" })).toMatchObject({ ok: false, reason: "taken" });
    expect(await freeSlots("c-b5", doctor, THURSDAY, NOW)).not.toContain("16:00");
    expect(await moveAppointment({ ...base, time: "17:30" })).toMatchObject({ ok: true, visit: { time: "17:30" } });
    expect(await freeSlots("c-b5", doctor, THURSDAY, NOW)).toContain("16:00");
  });

  it("frees a cancelled time and keeps a doctor who still has appointments", async () => {
    const { deleteDoctor } = await import("../lib/clinic");
    const { updateVisitStatus } = await import("../lib/crm-visits");
    const doctor = await clinic("c-b6");
    const first = await book("c-b6", doctor.id, { date: "2099-01-01", now: new Date("2098-12-30T09:00:00Z") });
    if (!first.ok) throw new Error(first.message);
    expect(await deleteDoctor("c-b6", doctor.id)).toMatchObject({ ok: false });
    await updateVisitStatus("c-b6", first.visit.id, "ملغي");
    expect(await deleteDoctor("c-b6", doctor.id)).toEqual({ ok: true });
  });
});

describe("booking in the chat", () => {
  async function chat(tenantId: string, conversationId = "conv-1", phone = "966501112233") {
    const bot = await import("../lib/clinic-bot");
    const sent: string[] = [];
    const ctx = { channel: "telegram" as const, tenantId, conversationId, recipientId: phone, customerName: "سارة", customerPhone: phone, sendText: async (text: string) => { sent.push(text); }, now: NOW };
    return { bot, ctx, sent, last: () => sent[sent.length - 1], say: (text: string, id?: string) => bot.handleClinicReply(ctx, { text, id }) };
  }

  it("does nothing when there is no doctor to book", async () => {
    const { saveClinicSettings } = await import("../lib/clinic");
    await saveClinicSettings("c-c0", { enabled: true });
    const { bot, ctx } = await chat("c-c0");
    expect(await bot.startClinicBooking(ctx, "")).toBe(false);
  });

  it("walks from specialty to a confirmed appointment by typed numbers", async () => {
    const { listAppointments } = await import("../lib/clinic");
    await clinic("c-c1");
    await clinic("c-c1", { name: "د. نورة", specialty: "جلدية" });
    const { bot, ctx, say, last } = await chat("c-c1");
    expect(await bot.startClinicBooking(ctx, "")).toBe(true);
    expect(last()).toContain("اختر العيادة");
    expect(await say("١")).toBe("handled"); // Arabic digits work too
    expect(last()).toContain("اختر اليوم");
    await say("2"); // tomorrow
    expect(last()).toContain("الأوقات المتاحة");
    await say("1");
    expect(last()).toContain("المراجع: سارة");
    expect(await say("تأكيد الحجز")).toBe("done");
    expect(last()).toContain("✅ تم حجز موعدك");
    expect(await listAppointments("c-c1", { from: "2026-11-11", to: "2026-11-11" })).toMatchObject([{ customerName: "سارة", time: "16:00", bookedBy: "المراجع", conversationId: "conv-1" }]);
  });

  it("asks for the branch first when the doctors are in more than one, and sends its map afterwards", async () => {
    const { saveClinicBranch } = await import("../lib/clinic");
    await saveClinicBranch("c-c7", { name: "العليا", address: "شارع التحلية", mapUrl: "https://maps.app.goo.gl/olaya" });
    await saveClinicBranch("c-c7", { name: "الشمال" });
    await clinic("c-c7", { name: "د. العليا", branchName: "العليا" });
    await clinic("c-c7", { name: "د. الشمال", specialty: "جلدية", branchName: "الشمال" });
    const { bot, ctx, say, last } = await chat("c-c7");
    await bot.startClinicBooking(ctx, "");
    expect(last()).toContain("اختر الفرع");
    await say("العليا");
    expect(last()).toContain("د. العليا: اختر اليوم"); // only that branch's specialty and doctor
    expect(last()).not.toContain("د. الشمال");
    await say("", `cl_day:${THURSDAY}`);
    await say("", "cl_t:16:00");
    expect(await say("", "cl_ok")).toBe("done");
    expect(last()).toContain("📍 العليا\nشارع التحلية\nhttps://maps.app.goo.gl/olaya");
  });

  it("books under another name, and offers new times when someone got there first", async () => {
    const { listAppointments } = await import("../lib/clinic");
    const doctor = await clinic("c-c2");
    const { bot, ctx, say, last } = await chat("c-c2");
    await bot.startClinicBooking(ctx, "");
    await say("", `cl_day:${THURSDAY}`);
    await say("", "cl_t:16:00");
    await say("", "cl_name");
    await say("محمد");
    expect(last()).toContain("المراجع: محمد");
    await book("c-c2", doctor.id, { patientName: "سبق", patientPhone: "966500000040" });
    expect(await say("", "cl_ok")).toBe("handled");
    expect(last()).toContain("لم يعد هذا الوقت متاحًا");
    await say("", "cl_t:16:30");
    expect(await say("", "cl_ok")).toBe("done");
    expect((await listAppointments("c-c2", { from: THURSDAY, to: THURSDAY })).map((visit) => visit.customerName)).toEqual(["سبق", "محمد"]);
  });

  it("asks again once, then hands the chat to a person", async () => {
    await clinic("c-c3");
    const { bot, ctx, say, last } = await chat("c-c3");
    await bot.startClinicBooking(ctx, "");
    expect(await say("كم السعر؟")).toBe("handled");
    expect(last()).toContain("من فضلك اختر");
    expect(await say("كم السعر؟")).toBe("agent");
  });

  it("confirms, moves and cancels only the customer's own appointment", async () => {
    const { getAppointment } = await import("../lib/clinic");
    const doctor = await clinic("c-c4");
    const booked = await book("c-c4", doctor.id, { conversationId: "conv-1" });
    if (!booked.ok) throw new Error(booked.message);
    const id = booked.visit.id;

    const stranger = await chat("c-c4", "conv-2", "966599999999");
    expect(await stranger.say("", `cl_cxy:${id}`)).toBe("done");
    expect((await getAppointment("c-c4", id))!.status).toBe("محجوز");

    const owner = await chat("c-c4");
    expect(await owner.say("تأكيد الحضور")).toBe("done"); // the template button's words
    expect((await getAppointment("c-c4", id))!.confirmedAt).not.toBe("");

    expect(await owner.say("", `cl_re:${id}`)).toBe("handled");
    await owner.say("", `cl_day:${THURSDAY}`);
    await owner.say("", "cl_t:17:00");
    expect(owner.last()).toContain("ننقل موعدك إليه؟");
    expect(await owner.say("", "cl_ok")).toBe("done");
    expect(await getAppointment("c-c4", id)).toMatchObject({ time: "17:00", confirmedAt: "" });

    expect(await owner.say("", `cl_cx:${id}`)).toBe("handled");
    expect((await getAppointment("c-c4", id))!.status).toBe("محجوز"); // asks first
    expect(await owner.say("", `cl_cxy:${id}`)).toBe("done");
    expect((await getAppointment("c-c4", id))!.status).toBe("ملغي");
  });

  it("ignores ordinary words when no booking is open", async () => {
    await clinic("c-c5");
    const { say } = await chat("c-c5", "conv-9");
    expect(await say("السلام عليكم")).toBe("ignored");
  });

  it("pages a long day without exceeding WhatsApp's ten rows", async () => {
    await clinic("c-c6", { periods: [{ start: "16:00", end: "22:00" }], slotMinutes: 30 });
    const { bot, ctx, say, last } = await chat("c-c6");
    await bot.startClinicBooking(ctx, "");
    await say("", `cl_day:${THURSDAY}`);
    const rows = last()!.split("\n").filter((line) => /^\d+\. /.test(line));
    expect(rows).toHaveLength(10);
    expect(last()).toContain("أوقات أخرى");
    expect(last()).toContain("يوم آخر");
  });
});

describe("clinic reminders and assistant", () => {
  it("names the doctor in the default reminder", async () => {
    const { renderReminder } = await import("../lib/crm-visit-reminders");
    expect(renderReminder("", { name: "سارة", project: "", day: "غدًا", time: "17:00", doctor: "د. أحمد" })).toBe("هلا سارة 🌷 تذكير بموعدك مع د. أحمد غدًا الساعة 17:00.");
  });

  it("never starts the sales assistant for a clinic", async () => {
    const { saveCrmAiSettings, startCrmAiThread } = await import("../lib/crm-ai");
    await clinic("c-ai");
    await saveCrmAiSettings("c-ai", true);
    expect(await startCrmAiThread("c-ai", "conv-ai", "")).toBe(false);
  });

  it("allows the booking step on every plan", async () => {
    const { validateBotNodesForPlan, PLAN_ORDER } = await import("../lib/plan-access");
    for (const plan of PLAN_ORDER) expect(validateBotNodesForPlan(plan, [{ id: "a", type: "حجز موعد" }], [])).toEqual({ ok: true });
  });

  it("gives outside systems nothing beyond the appointment itself", async () => {
    const { publicAppointment } = await import("../lib/clinic");
    const doctor = await clinic("c-api");
    const booked = await book("c-api", doctor.id, { notes: "سري" });
    if (!booked.ok) throw new Error(booked.message);
    expect(JSON.stringify(publicAppointment(booked.visit))).not.toContain("سري");
  });
});

describe("reception permissions", () => {
  it("opens the appointments without the campaigns permission", async () => {
    const { computeAllowedViews } = await import("../lib/permissions");
    expect(computeAllowedViews("موظف دعم", "المحادثات + المواعيد")).toEqual(["inbox", "pipeline"]);
    expect(computeAllowedViews("موظف دعم", "المحادثات + ساعات العمل")).not.toContain("pipeline");
  });
});

describe("patient files", () => {
  const owner = { tenantId: "c-p1", email: "owner@x.test", name: "المالك", role: "مالك الحساب" };

  it("encrypts medical details and notes, and logs who opened the file", async () => {
    const files = await import("../lib/clinic-patients");
    const { prisma } = await import("../lib/prisma");
    const saved = await files.savePatient(owner, { name: "مراجع", phone: "966501112233", medical: { allergies: "حساسية بنسلين", bloodType: "O+", gender: "أنثى", birthDate: "1990-02-30" } });
    if (!saved.ok) throw new Error(saved.error);
    expect(await files.addPatientNote(owner, saved.id, { visitDate: "2026-11-10", doctorName: "د. أحمد", note: "ألم في الضرس" })).toEqual({ ok: true });

    const raw = await prisma.$queryRawUnsafe<Array<{ medical: string }>>("SELECT medical FROM clinic_patients");
    const rawNotes = await prisma.$queryRawUnsafe<Array<{ note: string }>>("SELECT note FROM clinic_patient_notes");
    expect(raw[0].medical).not.toContain("بنسلين");
    expect(rawNotes[0].note).not.toContain("الضرس");

    const file = await files.openPatient(owner, saved.id);
    expect(file).toMatchObject({ medical: { allergies: "حساسية بنسلين", bloodType: "O+", birthDate: "" }, notes: [{ note: "ألم في الضرس", author: "المالك" }] });
    await files.openPatient(owner, saved.id);
    const again = await files.openPatient(owner, saved.id);
    expect(again!.access.filter((entry) => entry.action === "view")).toHaveLength(1);
    expect(again!.access.map((entry) => entry.action)).toEqual(expect.arrayContaining(["create", "note", "view"]));
  });

  it("opens only for the owner and the employees the owner names, within one workspace", async () => {
    const files = await import("../lib/clinic-patients");
    const { prisma } = await import("../lib/prisma");
    await prisma.employee.create({ data: { id: "emp-med", tenantId: "c-p1", name: "ممرضة", role: "موظف دعم", status: "متصل", permissions: "الكل", email: "nurse@x.test", initial: "م" } as never });
    const nurse = { tenantId: "c-p1", email: "nurse@x.test", name: "ممرضة", role: "موظف دعم" };
    expect(await files.canOpenMedicalFiles(nurse)).toBe(false);
    expect(await files.saveMedicalStaff("c-p1", ["emp-med", "emp-of-someone-else"])).toEqual(["emp-med"]);
    expect(await files.canOpenMedicalFiles(nurse)).toBe(true);
    const [patient] = await files.listPatients("c-p1");
    expect(await files.openPatient({ ...owner, tenantId: "c-p2" }, patient.id)).toBeNull();
    // The access log is the owner's.
    expect((await files.openPatient(nurse, patient.id))!.access).toEqual([]);
  });

  it("deletes a file with its notes and keeps the record of it", async () => {
    const files = await import("../lib/clinic-patients");
    const { prisma } = await import("../lib/prisma");
    const [patient] = await files.listPatients("c-p1");
    expect(await files.deletePatient(owner, patient.id)).toBe(true);
    expect(await files.listPatients("c-p1")).toEqual([]);
    const log = await prisma.$queryRawUnsafe<Array<{ action: string }>>("SELECT action FROM clinic_medical_access WHERE tenant_id = 'c-p1'");
    expect(log.map((entry) => entry.action)).toContain("delete");
  });
});
