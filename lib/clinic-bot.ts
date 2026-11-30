import { prisma } from "./prisma";
import { sendWhatsAppIdButtons, sendWhatsAppRowList } from "./whatsapp-send";
import { updateVisitStatus, todayInRiyadh, type Visit } from "./crm-visits";
import {
  addDays, announce, bookAppointment, confirmAppointment, freeSlots, getAppointment, getClinicSettings, getDoctor, listClinicBranches, listDoctors,
  moveAppointment, upcomingForPatient, weekdayOf, type Doctor
} from "./clinic";

/**
 * The customer's own booking over chat: specialty, doctor, day, time, confirm. Also what they do about an
 * appointment they already have (confirm, move, cancel) from the reminder's buttons.
 *
 * Every question is a short set of options. WhatsApp shows them as buttons or a list whose ids say what was
 * chosen; elsewhere (and when someone types) a number or the option's own words work too. The options last
 * shown are kept with the conversation. Kept free of imports from bot-engine (which imports this).
 */

export type ClinicCtx = {
  channel: "whatsapp" | "telegram" | "instagram" | "facebook" | "x" | "website";
  tenantId: string;
  conversationId: string;
  recipientId: string;
  customerName?: string;
  customerPhone?: string;
  sendText: (text: string) => Promise<unknown>;
  now?: Date;
};

/** Marker for a booking chat that is not a step of an auto-reply flow (it started from a reminder's button). */
export const CLINIC_WAITING = "__clinic__";
export const CLINIC_DEFAULT_INTRO = "أهلًا بك 🌷 لنحجز موعدك.";
const AUTHOR = "الرد الآلي";
/** How many appointments ahead one chat may hold through self-booking. */
export const MAX_SELF_BOOKED = 3;
/** A half-finished booking older than this starts over. */
const SESSION_TTL_MS = 6 * 60 * 60_000;
const MAX_MISSES = 2;
/** Ten rows is WhatsApp's most: up to eight times, plus "another day" and a person; a longer day is paged. */
const MAX_TIMES = 8;
const PAGE = 7;

type Option = { id: string; title: string };
type Session = {
  step: "branch" | "specialty" | "doctor" | "day" | "time" | "name" | "confirm" | "cancel";
  /** The branch the customer chose ("" when the clinic's doctors are all in one place). */
  branch: string;
  specialty: string;
  doctorId: string;
  date: string;
  time: string;
  patientName: string;
  /** The appointment being moved or cancelled ("" = a new booking). */
  visitId: string;
  options: Option[];
  misses: number;
  startedAt: string;
};

export type ClinicOutcome = "handled" | "done" | "agent" | "ignored";

let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_chat_sessions (
      conversation_id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      state TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

const nowOf = (ctx: ClinicCtx) => ctx.now ?? new Date();
const blank = (ctx: ClinicCtx): Session => ({ step: "specialty", branch: "", specialty: "", doctorId: "", date: "", time: "", patientName: "", visitId: "", options: [], misses: 0, startedAt: nowOf(ctx).toISOString() });

async function readSession(ctx: ClinicCtx): Promise<Session | null> {
  await ensureTable();
  const rows = await prisma.$queryRaw<Array<{ state: string; updated_at: string }>>`SELECT state, updated_at FROM clinic_chat_sessions WHERE conversation_id = ${ctx.conversationId} AND tenant_id = ${ctx.tenantId} LIMIT 1`;
  if (!rows[0] || nowOf(ctx).getTime() - new Date(rows[0].updated_at).getTime() > SESSION_TTL_MS) return null;
  try {
    return JSON.parse(rows[0].state) as Session;
  } catch {
    return null;
  }
}

async function saveSession(ctx: ClinicCtx, session: Session) {
  await ensureTable();
  await prisma.$executeRaw`DELETE FROM clinic_chat_sessions WHERE conversation_id = ${ctx.conversationId}`;
  await prisma.$executeRaw`INSERT INTO clinic_chat_sessions (conversation_id, tenant_id, state, updated_at) VALUES (${ctx.conversationId}, ${ctx.tenantId}, ${JSON.stringify(session)}, ${nowOf(ctx).toISOString()})`;
}

export async function endClinicSession(ctx: Pick<ClinicCtx, "conversationId">) {
  await ensureTable();
  await prisma.$executeRaw`DELETE FROM clinic_chat_sessions WHERE conversation_id = ${ctx.conversationId}`;
}

const WEEKDAY = new Intl.DateTimeFormat("ar-SA", { weekday: "long", timeZone: "UTC" });
const MONTH_DAY = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long", timeZone: "UTC" });

export function dayTitle(date: string, now: Date): string {
  const today = todayInRiyadh(now);
  const day = new Date(`${date}T00:00:00Z`);
  const word = date === today ? "اليوم" : date === addDays(today, 1) ? "غدًا" : WEEKDAY.format(day);
  return `${word} ${MONTH_DAY.format(day)}`;
}

export function timeTitle(time: string): string {
  const hour = Number(time.slice(0, 2));
  return `${hour % 12 || 12}:${time.slice(3)} ${hour < 12 ? "ص" : "م"}`;
}

/** Shows a question with its options, and remembers them so a typed answer can be matched. */
async function ask(ctx: ClinicCtx, session: Session, body: string, options: Option[]) {
  const shown = options.slice(0, 10);
  await saveSession(ctx, { ...session, options: shown });
  const numbered = `${body}\n${shown.map((option, index) => `${index + 1}. ${option.title}`).join("\n")}`;
  if (ctx.channel === "whatsapp") {
    const message = { tenantId: ctx.tenantId, conversationId: ctx.conversationId, to: ctx.recipientId, bodyText: body, displayText: numbered, author: AUTHOR };
    const fitsButtons = shown.length <= 3 && shown.every((option) => option.title.length <= 20);
    const result = fitsButtons
      ? await sendWhatsAppIdButtons({ ...message, buttons: shown })
      : await sendWhatsAppRowList({ ...message, buttonLabel: "اختر", rows: shown });
    if (result.ok) return;
  }
  await ctx.sendText(numbered);
}

const AGENT: Option = { id: "cl_agent", title: "التحدث مع موظف" };

async function bookable(ctx: ClinicCtx): Promise<Doctor[]> {
  const doctors = await listDoctors(ctx.tenantId, { activeOnly: true, now: nowOf(ctx) });
  return doctors.filter((doctor) => doctor.workDays.length && doctor.periods.length);
}

/** The doctors of the chosen branch; one without a branch is offered in every branch. */
const atBranch = (doctors: Doctor[], branch: string) => (branch ? doctors.filter((doctor) => !doctor.branchName || doctor.branchName === branch) : doctors);

/** Where to start: the branch, when the doctors are spread over more than one, then the specialty. */
async function askSpecialty(ctx: ClinicCtx, session: Session, intro: string): Promise<boolean> {
  const all = await bookable(ctx);
  if (!all.length) return false;
  const branches = [...new Set(all.map((doctor) => doctor.branchName).filter(Boolean))];
  const chosen = branches.includes(session.branch) ? session.branch : "";
  if (branches.length > 1 && !chosen) {
    await ask(ctx, { ...session, step: "branch", branch: "", specialty: "", doctorId: "" }, `${intro}\nاختر الفرع:`.trim(), [...branches.slice(0, 9).map((name) => ({ id: `cl_b:${name}`, title: name.slice(0, 24) })), AGENT]);
    return true;
  }
  const doctors = atBranch(all, chosen);
  session = { ...session, branch: chosen };
  const specialties = [...new Set(doctors.map((doctor) => doctor.specialty))];
  if (specialties.length === 1) return askDoctor(ctx, { ...session, specialty: specialties[0] }, intro);
  await ask(ctx, { ...session, step: "specialty" }, `${intro}\nاختر العيادة:`.trim(), [...specialties.slice(0, 9).map((name) => ({ id: `cl_s:${name}`, title: name.slice(0, 24) })), AGENT]);
  return true;
}

async function askDoctor(ctx: ClinicCtx, session: Session, intro = ""): Promise<boolean> {
  const doctors = atBranch(await bookable(ctx), session.branch).filter((doctor) => doctor.specialty === session.specialty);
  if (!doctors.length) return askSpecialty(ctx, { ...session, specialty: "" }, intro);
  if (doctors.length === 1) return askDay(ctx, { ...session, doctorId: doctors[0].id }, intro);
  await ask(ctx, { ...session, step: "doctor" }, `${intro}\nاختر الطبيب:`.trim(), [...doctors.slice(0, 9).map((doctor) => ({ id: `cl_d:${doctor.id}`, title: doctor.name.slice(0, 24) })), AGENT]);
  return true;
}

/** The coming days (within the clinic's booking window) on which the doctor still has a free time. */
export async function openDays(ctx: ClinicCtx, doctor: Doctor, ignoreVisitId = "", limit = 9): Promise<string[]> {
  const { bookingDays } = await getClinicSettings(ctx.tenantId);
  const today = todayInRiyadh(nowOf(ctx));
  const days: string[] = [];
  for (let offset = 0; offset <= bookingDays && days.length < limit; offset += 1) {
    const date = addDays(today, offset);
    if (!doctor.workDays.includes(weekdayOf(date)) || doctor.timeOff.includes(date)) continue;
    if ((await freeSlots(ctx.tenantId, doctor, date, nowOf(ctx), ignoreVisitId)).length) days.push(date);
  }
  return days;
}

async function askDay(ctx: ClinicCtx, session: Session, intro = ""): Promise<boolean> {
  const doctor = await getDoctor(ctx.tenantId, session.doctorId);
  if (!doctor?.active) return askSpecialty(ctx, { ...session, doctorId: "" }, intro);
  const days = await openDays(ctx, doctor, session.visitId);
  if (!days.length) {
    await ask(ctx, { ...session, step: "doctor" }, `${intro}\nلا توجد مواعيد متاحة قريبًا عند ${doctor.name}.`.trim(), [{ id: "cl_back", title: "طبيب آخر" }, AGENT]);
    return true;
  }
  await ask(ctx, { ...session, step: "day" }, `${intro}\n${doctor.name}: اختر اليوم`.trim(), [...days.map((date) => ({ id: `cl_day:${date}`, title: dayTitle(date, nowOf(ctx)).slice(0, 24) })), AGENT]);
  return true;
}

async function askTime(ctx: ClinicCtx, session: Session, offset = 0, intro = ""): Promise<boolean> {
  const doctor = await getDoctor(ctx.tenantId, session.doctorId);
  if (!doctor?.active) return askSpecialty(ctx, { ...session, doctorId: "" }, intro);
  const free = await freeSlots(ctx.tenantId, doctor, session.date, nowOf(ctx), session.visitId);
  if (!free.length) return askDay(ctx, { ...session, date: "" }, intro || "اكتملت مواعيد ذلك اليوم.");
  const paged = free.length > MAX_TIMES;
  const start = paged && offset < free.length ? offset : 0;
  const rows = free.slice(start, start + (paged ? PAGE : MAX_TIMES)).map((time) => ({ id: `cl_t:${time}`, title: timeTitle(time) }));
  if (paged) rows.push({ id: `cl_tm:${start + PAGE < free.length ? start + PAGE : 0}`, title: "أوقات أخرى" });
  rows.push({ id: "cl_redo", title: "يوم آخر" });
  await ask(ctx, { ...session, step: "time" }, `${intro}\nالأوقات المتاحة ${dayTitle(session.date, nowOf(ctx))}:`.trim(), [...rows, AGENT]);
  return true;
}

/** The name to book under until the customer says otherwise (nothing, when all we have is their number). */
function defaultName(ctx: ClinicCtx) {
  const name = (ctx.customerName ?? "").trim();
  return !name || name === ctx.customerPhone || /^[+\d\s]+$/.test(name) || /^عميل\s+\S+$/.test(name) ? "" : name.slice(0, 60);
}

async function askName(ctx: ClinicCtx, session: Session) {
  await saveSession(ctx, { ...session, step: "name", options: [] });
  await ctx.sendText("اكتب اسم المراجع من فضلك.");
}

async function askConfirm(ctx: ClinicCtx, session: Session) {
  const doctor = await getDoctor(ctx.tenantId, session.doctorId);
  if (!doctor?.active) return askSpecialty(ctx, { ...session, doctorId: "" }, "");
  const moving = Boolean(session.visitId);
  if (!moving && !session.patientName) return askName(ctx, session);
  const lines = [
    `${doctor.specialty} · ${doctor.name}`,
    `${dayTitle(session.date, nowOf(ctx))} الساعة ${timeTitle(session.time)}`,
    ...(moving ? [] : [`المراجع: ${session.patientName}`]),
    ...(doctor.branchName ? [doctor.branchName] : []),
    moving ? "ننقل موعدك إليه؟" : "نؤكد الحجز؟"
  ];
  await ask(ctx, { ...session, step: "confirm" }, lines.join("\n"), [
    { id: "cl_ok", title: moving ? "تأكيد النقل" : "تأكيد الحجز" },
    { id: "cl_redo", title: "تغيير الوقت" },
    moving ? AGENT : { id: "cl_name", title: "اسم آخر" }
  ]);
}

/**
 * Opens the booking chat. False when there is nothing to book (the clinic is off or has no doctor with
 * hours), so the auto-reply flow can carry on past this step.
 */
export async function startClinicBooking(ctx: ClinicCtx, intro: string): Promise<boolean> {
  if (!(await getClinicSettings(ctx.tenantId)).enabled) return false;
  const held = await upcomingForPatient(ctx.tenantId, { conversationId: ctx.conversationId, phone: ctx.customerPhone }, nowOf(ctx));
  const session = { ...blank(ctx), patientName: defaultName(ctx) };
  if (held.length >= MAX_SELF_BOOKED) {
    await showAppointment(ctx, held[0], `لديك ${held.length} مواعيد قادمة. أقربها:`);
    return true;
  }
  return askSpecialty(ctx, session, intro.trim() || CLINIC_DEFAULT_INTRO);
}

async function showAppointment(ctx: ClinicCtx, visit: Visit, intro: string) {
  await ask(ctx, { ...blank(ctx), step: "cancel" }, `${intro}\n${dayTitle(visit.date, nowOf(ctx))} الساعة ${timeTitle(visit.time)} مع ${visit.doctorName}`, appointmentButtons(visit.id));
}

export function appointmentButtons(visitId: string): Option[] {
  return [{ id: `cl_conf:${visitId}`, title: "تأكيد الحضور" }, { id: `cl_re:${visitId}`, title: "تغيير الموعد" }, { id: `cl_cx:${visitId}`, title: "إلغاء الموعد" }];
}

/** An appointment the chatting customer may act on: theirs, still booked and not yet past. */
async function ownAppointment(ctx: ClinicCtx, visitId: string): Promise<Visit | null> {
  const mine = await upcomingForPatient(ctx.tenantId, { conversationId: ctx.conversationId, phone: ctx.customerPhone }, nowOf(ctx));
  return mine.find((visit) => visit.id === visitId) ?? null;
}

function matchOption(options: Option[], reply: { id?: string; text: string }): string {
  if (reply.id?.startsWith("cl_")) return reply.id;
  const typed = reply.text.trim().replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  if (!typed) return "";
  if (/^\d{1,2}$/.test(typed)) return options[Number(typed) - 1]?.id ?? "";
  return options.find((option) => option.title === typed)?.id ?? "";
}

/** The words of the reminder template's quick-reply buttons, and the action each stands for. */
const TEMPLATE_BUTTONS: Record<string, string> = { "تأكيد الحضور": "cl_conf", "تغيير الموعد": "cl_re", "إلغاء الموعد": "cl_cx" };

/**
 * Handles one customer message for the clinic. "ignored": it was not about the clinic (the normal auto-reply
 * should take it). "agent": hand the chat to a person. "done": the booking chat is over.
 */
export async function handleClinicReply(ctx: ClinicCtx, reply: { id?: string; text: string }): Promise<ClinicOutcome> {
  const session = await readSession(ctx);
  let action = matchOption(session?.options ?? [], reply);

  // A template's button arrives as plain words: it is about the patient's nearest appointment.
  if (!action && TEMPLATE_BUTTONS[reply.text.trim()]) {
    const [next] = await upcomingForPatient(ctx.tenantId, { conversationId: ctx.conversationId, phone: ctx.customerPhone }, nowOf(ctx));
    if (next) action = `${TEMPLATE_BUTTONS[reply.text.trim()]}:${next.id}`;
  }

  const [verb, ...rest] = action.split(":");
  const value = rest.join(":");

  // ---- An appointment they already have (works without a session: the buttons carry the appointment).
  if (verb === "cl_conf" || verb === "cl_re" || verb === "cl_cx" || verb === "cl_cxy" || verb === "cl_keep") {
    const visit = await ownAppointment(ctx, value);
    if (!visit) {
      await endClinicSession(ctx);
      await ctx.sendText("هذا الموعد لم يعد قابلًا للتغيير.");
      return "done";
    }
    if (verb === "cl_conf") {
      await confirmAppointment(ctx.tenantId, visit.id, nowOf(ctx));
      await endClinicSession(ctx);
      await ctx.sendText(`✅ شكرًا لتأكيدك. ننتظرك ${dayTitle(visit.date, nowOf(ctx))} الساعة ${timeTitle(visit.time)}.`);
      return "done";
    }
    if (verb === "cl_keep") {
      await endClinicSession(ctx);
      await ctx.sendText("تمام، موعدك كما هو.");
      return "done";
    }
    if (verb === "cl_cx") {
      await ask(ctx, { ...blank(ctx), step: "cancel", visitId: visit.id }, `نلغي موعدك ${dayTitle(visit.date, nowOf(ctx))} الساعة ${timeTitle(visit.time)} مع ${visit.doctorName}؟`, [
        { id: `cl_cxy:${visit.id}`, title: "نعم، ألغه" }, { id: `cl_keep:${visit.id}`, title: "لا، أبقه" }
      ]);
      return "handled";
    }
    if (verb === "cl_cxy") {
      const cancelled = await updateVisitStatus(ctx.tenantId, visit.id, "ملغي", "المراجع");
      await endClinicSession(ctx);
      if (cancelled.ok) {
        const after = await getAppointment(ctx.tenantId, visit.id);
        if (after) await announce(ctx.tenantId, "appointment.updated", after);
      }
      await ctx.sendText(cancelled.ok ? "تم إلغاء موعدك. يسعدنا حجز موعد آخر متى شئت." : "تعذر الإلغاء، سيتواصل معك موظفنا.");
      return cancelled.ok ? "done" : "agent";
    }
    const doctor = await getDoctor(ctx.tenantId, visit.doctorId);
    if (!doctor?.active) return "agent";
    await askDay(ctx, { ...blank(ctx), visitId: visit.id, doctorId: doctor.id, specialty: doctor.specialty, patientName: visit.customerName }, `موعدك الحالي ${dayTitle(visit.date, nowOf(ctx))} الساعة ${timeTitle(visit.time)}.`);
    return "handled";
  }

  if (!session) {
    // A tap on an old question: the booking it belonged to has expired.
    if (!reply.id?.startsWith("cl_")) return "ignored";
    return (await startClinicBooking(ctx, "انتهت مدة الطلب السابق، لنبدأ من جديد.")) ? "handled" : "agent";
  }

  if (action === "cl_agent") {
    await endClinicSession(ctx);
    return "agent";
  }

  if (session.step === "name" && !action) {
    const name = reply.text.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim();
    if (name.length < 2 || name.length > 60 || /^[+\d\s]+$/.test(name)) {
      await ctx.sendText("اكتب اسم المراجع من فضلك (حرفين على الأقل).");
      return "handled";
    }
    await askConfirm(ctx, { ...session, patientName: name, misses: 0 });
    return "handled";
  }

  const next: Session = { ...session, misses: 0 };
  if (verb === "cl_b") { await askSpecialty(ctx, { ...next, branch: value, specialty: "", doctorId: "" }, ""); return "handled"; }
  if (verb === "cl_s") { await askDoctor(ctx, { ...next, specialty: value, doctorId: "" }); return "handled"; }
  if (verb === "cl_d") {
    const doctor = await getDoctor(ctx.tenantId, value);
    if (doctor?.active) await askDay(ctx, { ...next, doctorId: doctor.id, specialty: doctor.specialty });
    else await askSpecialty(ctx, next, "");
    return "handled";
  }
  if (verb === "cl_day" && next.doctorId) { await askTime(ctx, { ...next, date: value }); return "handled"; }
  if (verb === "cl_tm" && next.date) { await askTime(ctx, next, Number(value) || 0); return "handled"; }
  if (verb === "cl_t" && next.doctorId && next.date) { await askConfirm(ctx, { ...next, time: value }); return "handled"; }
  if (verb === "cl_redo" && next.doctorId) { await askDay(ctx, { ...next, date: "", time: "" }); return "handled"; }
  if (verb === "cl_back") { await askSpecialty(ctx, { ...next, branch: "", specialty: "", doctorId: "" }, ""); return "handled"; }
  if (verb === "cl_name") { await askName(ctx, next); return "handled"; }

  if (verb === "cl_ok" && next.step === "confirm" && next.doctorId && next.date && next.time) {
    if (!next.visitId && (await upcomingForPatient(ctx.tenantId, { conversationId: ctx.conversationId, phone: ctx.customerPhone }, nowOf(ctx))).length >= MAX_SELF_BOOKED) {
      await endClinicSession(ctx);
      return "agent";
    }
    const result = next.visitId
      ? await moveAppointment({ tenantId: ctx.tenantId, visitId: next.visitId, doctorId: next.doctorId, date: next.date, time: next.time, actor: "المراجع", now: nowOf(ctx) })
      : await bookAppointment({ tenantId: ctx.tenantId, doctorId: next.doctorId, date: next.date, time: next.time, patientName: next.patientName, patientPhone: ctx.customerPhone, conversationId: ctx.conversationId, bookedBy: "المراجع", now: nowOf(ctx) });
    if (result.ok) {
      await endClinicSession(ctx);
      await ctx.sendText(`✅ ${next.visitId ? "تم نقل موعدك إلى" : "تم حجز موعدك:"} ${dayTitle(result.visit.date, nowOf(ctx))} الساعة ${timeTitle(result.visit.time)} مع ${result.visit.doctorName}.${await branchLines(ctx, next.doctorId)}`);
      return "done";
    }
    if (result.reason === "taken" || result.reason === "past" || result.reason === "not_a_slot") {
      await askTime(ctx, { ...next, time: "" }, 0, "عذرًا، لم يعد هذا الوقت متاحًا.");
      return "handled";
    }
    await ctx.sendText(result.message);
    await endClinicSession(ctx);
    return "agent";
  }

  // Something that answers none of the options: show the question again, then give up and fetch a person.
  if (reply.id) return "handled";
  if (!reply.text.trim()) return "ignored";
  if (session.misses + 1 >= MAX_MISSES) {
    await endClinicSession(ctx);
    return "agent";
  }
  await ask(ctx, { ...session, misses: session.misses + 1 }, "من فضلك اختر من القائمة:", session.options);
  return "handled";
}

/** Where to go: the doctor's branch with its address and map, when the clinic wrote them. */
async function branchLines(ctx: ClinicCtx, doctorId: string): Promise<string> {
  const doctor = await getDoctor(ctx.tenantId, doctorId);
  if (!doctor?.branchName) return "";
  const branch = (await listClinicBranches(ctx.tenantId)).find((item) => item.name === doctor.branchName);
  return [`\n📍 ${doctor.branchName}`, branch?.address, branch?.mapUrl].filter(Boolean).join("\n");
}

/** Whether a booking chat of this conversation started after `since` is still open (and when it began). */
export async function clinicSessionStartedAt(ctx: ClinicCtx): Promise<string | null> {
  return (await readSession(ctx))?.startedAt ?? null;
}

/** Whether a message is one of the clinic's own: a tapped option, or a reminder template's button. */
export function isClinicAction(reply: { id?: string; text?: string }): boolean {
  return Boolean(reply.id?.startsWith("cl_") || (!reply.id && TEMPLATE_BUTTONS[(reply.text ?? "").trim()]));
}
