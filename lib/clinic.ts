import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { recordLeadEvent } from "./lead-timeline";
import { ensureVisitTables, isValidDate, isValidTime, todayInRiyadh, toVisit, VISIT_COLUMNS, type Visit, type VisitRow } from "./crm-visits";

/**
 * The clinic side of the appointments: doctors with their weekly hours, the time slots those hours produce,
 * and booking a slot so that no two patients can hold the same time with the same doctor.
 *
 * An appointment is a row of crm_visits (lib/crm-visits.ts) with a doctor, a start minute and a duration, so
 * statuses, reminders and statistics work as they do for any other visit. The kind of business is not guessed:
 * a workspace is a clinic once it is switched on (at sign-up for healthcare, or by the owner).
 */

export const SLOT_LENGTHS = [10, 15, 20, 30, 45, 60, 90] as const;
export const MAX_DOCTORS = 100;
/** How far ahead an appointment may be booked by an employee. The customer's own booking is limited by the clinic's setting. */
export const MAX_DAYS_AHEAD = 365;
export const DEFAULT_BOOKING_DAYS = 14;
const IS_POSTGRES = (process.env.DATABASE_URL ?? "").startsWith("postgres");

let ready: Promise<void> | null = null;
function ensureTables() {
  ready ??= (async () => {
    await ensureVisitTables();
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_settings (
      tenant_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      booking_days INTEGER NOT NULL DEFAULT ${DEFAULT_BOOKING_DAYS},
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_doctors (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      specialty TEXT NOT NULL DEFAULT '',
      branch_name TEXT NOT NULL DEFAULT '',
      work_days TEXT NOT NULL DEFAULT '',
      periods TEXT NOT NULL DEFAULT '',
      slot_minutes INTEGER NOT NULL DEFAULT 30,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS clinic_doctors_tenant ON clinic_doctors (tenant_id)`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_time_off (
      doctor_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      off_date TEXT NOT NULL,
      PRIMARY KEY (doctor_id, off_date)
    )`);
    // The clinic's own branches, apart from the shop's branches (lib/branches.ts, used by the catalog and "nearest branch").
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_branches (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      map_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS clinic_branches_tenant ON clinic_branches (tenant_id)`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

export type ClinicSettings = { enabled: boolean; bookingDays: number };

export async function getClinicSettings(tenantId: string): Promise<ClinicSettings> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ enabled: number; booking_days: number }>>`SELECT enabled, booking_days FROM clinic_settings WHERE tenant_id = ${tenantId} LIMIT 1`;
  return { enabled: rows[0]?.enabled === 1, bookingDays: rows[0]?.booking_days ?? DEFAULT_BOOKING_DAYS };
}

export async function isClinic(tenantId: string): Promise<boolean> {
  return (await getClinicSettings(tenantId)).enabled;
}

export async function saveClinicSettings(tenantId: string, input: { enabled?: unknown; bookingDays?: unknown }): Promise<{ ok: true; settings: ClinicSettings } | { ok: false; error: string }> {
  const current = await getClinicSettings(tenantId);
  const bookingDays = input.bookingDays === undefined ? current.bookingDays : Number(input.bookingDays);
  if (!Number.isInteger(bookingDays) || bookingDays < 1 || bookingDays > 60) return { ok: false, error: "مدة الحجز المسبق من يوم إلى 60 يومًا" };
  const enabled = input.enabled === undefined ? current.enabled : input.enabled === true;
  await prisma.$executeRaw`DELETE FROM clinic_settings WHERE tenant_id = ${tenantId}`;
  await prisma.$executeRaw`INSERT INTO clinic_settings (tenant_id, enabled, booking_days, updated_at) VALUES (${tenantId}, ${enabled ? 1 : 0}, ${bookingDays}, ${new Date().toISOString()})`;
  return { ok: true, settings: { enabled, bookingDays } };
}

// ---- Branches

export const MAX_BRANCHES = 50;
export type ClinicBranch = { id: string; name: string; address: string; phone: string; mapUrl: string; doctors: number };
export type ClinicBranchInput = { name?: unknown; address?: unknown; phone?: unknown; mapUrl?: unknown };

export async function listClinicBranches(tenantId: string): Promise<ClinicBranch[]> {
  await ensureTables();
  const [rows, doctors] = await Promise.all([
    prisma.$queryRaw<Array<{ id: string; name: string; address: string; phone: string; map_url: string }>>`SELECT id, name, address, phone, map_url FROM clinic_branches WHERE tenant_id = ${tenantId} ORDER BY created_at ASC LIMIT 100`,
    prisma.$queryRaw<Array<{ branch_name: string }>>`SELECT branch_name FROM clinic_doctors WHERE tenant_id = ${tenantId}`
  ]);
  return rows.map((row) => ({ id: row.id, name: row.name, address: row.address, phone: row.phone, mapUrl: row.map_url, doctors: doctors.filter((doctor) => doctor.branch_name === row.name).length }));
}

/** Adds a branch, or updates one when an id is given. Its doctors follow a new name. */
export async function saveClinicBranch(tenantId: string, input: ClinicBranchInput, id?: string): Promise<{ ok: true; branch: ClinicBranch } | { ok: false; error: string }> {
  const branches = await listClinicBranches(tenantId);
  const current = id !== undefined ? branches.find((branch) => branch.id === id) : undefined;
  if (id !== undefined && !current) return { ok: false, error: "الفرع غير موجود" };
  if (!current && branches.length >= MAX_BRANCHES) return { ok: false, error: `الحد الأقصى ${MAX_BRANCHES} فرعًا` };
  const name = clean(input.name, 80);
  if (name.length < 2) return { ok: false, error: "اكتب اسم الفرع" };
  if (branches.some((branch) => branch.name === name && branch.id !== current?.id)) return { ok: false, error: "يوجد فرع بالاسم نفسه" };
  const mapUrl = clean(input.mapUrl, 500);
  if (mapUrl && !/^https:\/\/[^\s]+$/.test(mapUrl)) return { ok: false, error: "رابط الخريطة يجب أن يبدأ بـ https://" };
  const address = clean(input.address, 200);
  const phone = clean(input.phone, 30);
  const now = new Date().toISOString();
  const branchId = current?.id ?? `cbr-${randomUUID()}`;
  if (current) {
    await prisma.$executeRaw`UPDATE clinic_branches SET name = ${name}, address = ${address}, phone = ${phone}, map_url = ${mapUrl}, updated_at = ${now} WHERE id = ${branchId} AND tenant_id = ${tenantId}`;
    if (current.name !== name) await prisma.$executeRaw`UPDATE clinic_doctors SET branch_name = ${name}, updated_at = ${now} WHERE tenant_id = ${tenantId} AND branch_name = ${current.name}`;
  } else {
    await prisma.$executeRaw`INSERT INTO clinic_branches (id, tenant_id, name, address, phone, map_url, created_at, updated_at) VALUES (${branchId}, ${tenantId}, ${name}, ${address}, ${phone}, ${mapUrl}, ${now}, ${now})`;
  }
  return { ok: true, branch: (await listClinicBranches(tenantId)).find((branch) => branch.id === branchId)! };
}

/** A branch with doctors is not deleted: they are moved first, so no patient is sent to a place that no longer shows. */
export async function deleteClinicBranch(tenantId: string, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const branch = (await listClinicBranches(tenantId)).find((item) => item.id === id);
  if (!branch) return { ok: false, error: "الفرع غير موجود" };
  if (branch.doctors) return { ok: false, error: `في هذا الفرع ${branch.doctors === 1 ? "طبيب واحد" : `${branch.doctors} أطباء`}. انقلهم إلى فرع آخر أولًا.` };
  await prisma.$executeRaw`DELETE FROM clinic_branches WHERE id = ${id} AND tenant_id = ${tenantId}`;
  return { ok: true };
}

// ---- Doctors

export type Period = { start: string; end: string };
export type Doctor = {
  id: string;
  name: string;
  specialty: string;
  branchName: string;
  /** 0 = Sunday ... 6 = Saturday. */
  workDays: number[];
  /** One or two working periods a day (a morning and an evening shift). */
  periods: Period[];
  slotMinutes: number;
  active: boolean;
  /** Coming dates the doctor is away. */
  timeOff: string[];
};

type DoctorRow = { id: string; name: string; specialty: string; branch_name: string; work_days: string; periods: string; slot_minutes: number; active: number };

export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const addDays = (date: string, days: number) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);

function toDoctor(row: DoctorRow, timeOff: string[]): Doctor {
  let periods: Period[] = [];
  try {
    const parsed = JSON.parse(row.periods || "[]");
    if (Array.isArray(parsed)) periods = parsed.filter((period) => isValidTime(period?.start) && isValidTime(period?.end));
  } catch {
    periods = [];
  }
  return {
    id: row.id, name: row.name, specialty: row.specialty, branchName: row.branch_name,
    workDays: row.work_days.split(",").filter(Boolean).map(Number), periods, slotMinutes: Number(row.slot_minutes), active: Number(row.active) === 1, timeOff
  };
}

export async function listDoctors(tenantId: string, options: { activeOnly?: boolean; now?: Date } = {}): Promise<Doctor[]> {
  await ensureTables();
  const today = todayInRiyadh(options.now ?? new Date());
  const [rows, off] = await Promise.all([
    prisma.$queryRaw<DoctorRow[]>`SELECT id, name, specialty, branch_name, work_days, periods, slot_minutes, active FROM clinic_doctors WHERE tenant_id = ${tenantId} ORDER BY specialty ASC, name ASC LIMIT 200`,
    prisma.$queryRaw<Array<{ doctor_id: string; off_date: string }>>`SELECT doctor_id, off_date FROM clinic_time_off WHERE tenant_id = ${tenantId} AND off_date >= ${today} ORDER BY off_date ASC`
  ]);
  const doctors = rows.map((row) => toDoctor(row, off.filter((item) => item.doctor_id === row.id).map((item) => item.off_date)));
  return options.activeOnly ? doctors.filter((doctor) => doctor.active) : doctors;
}

export async function getDoctor(tenantId: string, id: string): Promise<Doctor | null> {
  return (await listDoctors(tenantId)).find((doctor) => doctor.id === id) ?? null;
}

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

export type DoctorInput = { name?: unknown; specialty?: unknown; branchName?: unknown; workDays?: unknown; periods?: unknown; slotMinutes?: unknown; active?: unknown };

function validateDoctor(input: DoctorInput): { ok: true; value: Omit<Doctor, "id" | "timeOff"> } | { ok: false; error: string } {
  const name = clean(input.name, 60);
  if (name.length < 2) return { ok: false, error: "اكتب اسم الطبيب" };
  const specialty = clean(input.specialty, 40);
  if (!specialty) return { ok: false, error: "اكتب التخصص" };
  const workDays = Array.isArray(input.workDays) ? [...new Set(input.workDays.map(Number))].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).sort() : [];
  if (!workDays.length) return { ok: false, error: "اختر يوم عمل واحدًا على الأقل" };
  const slotMinutes = Number(input.slotMinutes);
  if (!(SLOT_LENGTHS as readonly number[]).includes(slotMinutes)) return { ok: false, error: "مدة الموعد غير صالحة" };
  const raw = Array.isArray(input.periods) ? input.periods.slice(0, 2) : [];
  const periods: Period[] = [];
  for (const period of raw as Array<{ start?: unknown; end?: unknown }>) {
    if (!period?.start && !period?.end) continue;
    if (!isValidTime(period.start) || !isValidTime(period.end)) return { ok: false, error: "وقت الدوام غير صالح" };
    if (minutesOf(period.end) - minutesOf(period.start) < slotMinutes) return { ok: false, error: "نهاية الدوام يجب أن تكون بعد بدايته بمدة موعد على الأقل" };
    periods.push({ start: period.start, end: period.end });
  }
  periods.sort((a, b) => a.start.localeCompare(b.start));
  if (!periods.length) return { ok: false, error: "حدد وقت الدوام" };
  if (periods.length === 2 && periods[1].start < periods[0].end) return { ok: false, error: "فترتا الدوام متداخلتان" };
  return { ok: true, value: { name, specialty, branchName: clean(input.branchName, 80), workDays, periods, slotMinutes, active: input.active !== false } };
}

/** Adds a doctor, or updates one when an id is given. Existing appointments keep their times. */
export async function saveDoctor(tenantId: string, input: DoctorInput, id?: string): Promise<{ ok: true; doctor: Doctor } | { ok: false; error: string }> {
  const checked = validateDoctor(input);
  if (!checked.ok) return checked;
  const value = checked.value;
  const doctors = await listDoctors(tenantId);
  if (id && !doctors.some((doctor) => doctor.id === id)) return { ok: false, error: "الطبيب غير موجود" };
  if (!id && doctors.length >= MAX_DOCTORS) return { ok: false, error: `الحد الأقصى ${MAX_DOCTORS} طبيب` };
  const doctorId = id || `doc-${randomUUID()}`;
  const now = new Date().toISOString();
  const workDays = value.workDays.join(",");
  const periods = JSON.stringify(value.periods);
  if (id) {
    await prisma.$executeRaw`UPDATE clinic_doctors SET name = ${value.name}, specialty = ${value.specialty}, branch_name = ${value.branchName}, work_days = ${workDays}, periods = ${periods}, slot_minutes = ${value.slotMinutes}, active = ${value.active ? 1 : 0}, updated_at = ${now} WHERE id = ${id} AND tenant_id = ${tenantId}`;
  } else {
    await prisma.$executeRaw`INSERT INTO clinic_doctors (id, tenant_id, name, specialty, branch_name, work_days, periods, slot_minutes, active, created_at, updated_at) VALUES (${doctorId}, ${tenantId}, ${value.name}, ${value.specialty}, ${value.branchName}, ${workDays}, ${periods}, ${value.slotMinutes}, ${value.active ? 1 : 0}, ${now}, ${now})`;
  }
  return { ok: true, doctor: (await getDoctor(tenantId, doctorId))! };
}

export async function upcomingCountForDoctor(tenantId: string, doctorId: string, options: { date?: string; now?: Date } = {}): Promise<number> {
  await ensureTables();
  const today = todayInRiyadh(options.now ?? new Date());
  const rows = options.date
    ? await prisma.$queryRaw<Array<{ n: number | bigint }>>`SELECT COUNT(*) AS n FROM crm_visits WHERE tenant_id = ${tenantId} AND doctor_id = ${doctorId} AND status = 'محجوز' AND visit_date = ${options.date}`
    : await prisma.$queryRaw<Array<{ n: number | bigint }>>`SELECT COUNT(*) AS n FROM crm_visits WHERE tenant_id = ${tenantId} AND doctor_id = ${doctorId} AND status = 'محجوز' AND visit_date >= ${today}`;
  return Number(rows[0]?.n ?? 0);
}

/** A doctor with appointments ahead is not deleted (the patients are still expected): switch them off instead. */
export async function deleteDoctor(tenantId: string, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await getDoctor(tenantId, id))) return { ok: false, error: "الطبيب غير موجود" };
  const upcoming = await upcomingCountForDoctor(tenantId, id);
  if (upcoming) return { ok: false, error: `للطبيب ${upcoming} موعد قادم. ألغها أو انقلها أولًا، أو أوقف الحجز عنده.` };
  await prisma.$executeRaw`DELETE FROM clinic_time_off WHERE doctor_id = ${id} AND tenant_id = ${tenantId}`;
  await prisma.$executeRaw`DELETE FROM clinic_doctors WHERE id = ${id} AND tenant_id = ${tenantId}`;
  return { ok: true };
}

/** Marks a doctor away on a date (or back). Booked patients of that date are not cancelled: their number is returned so the clinic can contact them. */
export async function setTimeOff(tenantId: string, doctorId: string, date: unknown, off: boolean): Promise<{ ok: true; booked: number } | { ok: false; error: string }> {
  if (!isValidDate(date)) return { ok: false, error: "تاريخ غير صالح" };
  if (!(await getDoctor(tenantId, doctorId))) return { ok: false, error: "الطبيب غير موجود" };
  await prisma.$executeRaw`DELETE FROM clinic_time_off WHERE doctor_id = ${doctorId} AND tenant_id = ${tenantId} AND off_date = ${date}`;
  if (off) await prisma.$executeRaw`INSERT INTO clinic_time_off (doctor_id, tenant_id, off_date) VALUES (${doctorId}, ${tenantId}, ${date})`;
  return { ok: true, booked: off ? await upcomingCountForDoctor(tenantId, doctorId, { date }) : 0 };
}

// ---- Slots

/** Every slot start the doctor's hours produce on a date (none on a day off). */
export function slotsOfDay(doctor: Pick<Doctor, "workDays" | "periods" | "slotMinutes" | "timeOff">, date: string): string[] {
  if (!doctor.workDays.includes(weekdayOf(date)) || doctor.timeOff.includes(date)) return [];
  const slots: string[] = [];
  for (const period of doctor.periods) {
    for (let at = minutesOf(period.start); at + doctor.slotMinutes <= minutesOf(period.end); at += doctor.slotMinutes) slots.push(timeOf(at));
  }
  return slots;
}

function nowMinutesInRiyadh(now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  return Number(parts.find((part) => part.type === "hour")?.value) * 60 + Number(parts.find((part) => part.type === "minute")?.value);
}

export function isPastSlot(date: string, time: string, now: Date = new Date()): boolean {
  const today = todayInRiyadh(now);
  return date < today || (date === today && minutesOf(time) <= nowMinutesInRiyadh(now));
}

/** The appointments (any status) between two dates, doctors' appointments only. */
export async function listAppointments(tenantId: string, range: { from: string; to: string }): Promise<Visit[]> {
  await ensureTables();
  const rows = await prisma.$queryRawUnsafe<VisitRow[]>(`SELECT ${VISIT_COLUMNS} FROM crm_visits WHERE tenant_id = $1 AND doctor_id <> '' AND visit_date >= $2 AND visit_date <= $3 ORDER BY visit_date ASC, visit_time ASC LIMIT 2000`, tenantId, range.from, range.to);
  return rows.map(toVisit);
}

export async function getAppointment(tenantId: string, id: string): Promise<Visit | null> {
  await ensureTables();
  const rows = await prisma.$queryRawUnsafe<VisitRow[]>(`SELECT ${VISIT_COLUMNS} FROM crm_visits WHERE id = $1 AND tenant_id = $2 AND doctor_id <> '' LIMIT 1`, id, tenantId);
  return rows[0] ? toVisit(rows[0]) : null;
}

/** The booked appointments a patient still has ahead of them, found by conversation or phone. */
export async function upcomingForPatient(tenantId: string, input: { conversationId?: string; phone?: string }, now: Date = new Date()): Promise<Visit[]> {
  await ensureTables();
  const today = todayInRiyadh(now);
  const rows = await prisma.$queryRawUnsafe<VisitRow[]>(
    `SELECT ${VISIT_COLUMNS} FROM crm_visits WHERE tenant_id = $1 AND doctor_id <> '' AND status = 'محجوز' AND visit_date >= $2 AND ((conversation_id <> '' AND conversation_id = $3) OR (customer_phone <> '' AND customer_phone = $4)) ORDER BY visit_date ASC, visit_time ASC LIMIT 20`,
    tenantId, today, input.conversationId ?? "", (input.phone ?? "").trim()
  );
  return rows.map(toVisit).filter((visit) => !isPastSlot(visit.date, visit.time, now));
}

/** The slots of a doctor on a date that nobody holds and that are still to come. */
export async function freeSlots(tenantId: string, doctor: Doctor, date: string, now: Date = new Date(), ignoreVisitId = ""): Promise<string[]> {
  const all = slotsOfDay(doctor, date).filter((time) => !isPastSlot(date, time, now));
  if (!all.length) return [];
  const taken = (await listAppointments(tenantId, { from: date, to: date })).filter((visit) => visit.doctorId === doctor.id && visit.id !== ignoreVisitId && (visit.status === "محجوز" || visit.status === "تم الحضور"));
  return all.filter((time) => {
    const start = minutesOf(time);
    return !taken.some((visit) => minutesOf(visit.time) < start + doctor.slotMinutes && minutesOf(visit.time) + visit.duration > start);
  });
}

// ---- Booking

export type AppointmentFailure = "no_doctor" | "invalid" | "past" | "not_a_slot" | "taken" | "patient_busy" | "no_patient" | "not_found";
export type AppointmentResult = { ok: true; visit: Visit } | { ok: false; reason: AppointmentFailure; message: string };

const FAILURES: Record<AppointmentFailure, string> = {
  no_doctor: "الطبيب غير موجود أو لا يستقبل حجوزات",
  invalid: "التاريخ أو الوقت غير صالح",
  past: "لا يمكن حجز موعد في وقت مضى",
  not_a_slot: "هذا الوقت خارج دوام الطبيب",
  taken: "هذا الوقت محجوز لمراجع آخر",
  patient_busy: "للمراجع موعد آخر في الوقت نفسه",
  no_patient: "اسم المراجع أو جواله مطلوب",
  not_found: "الموعد غير موجود أو لم يعد قابلًا للتغيير"
};
const fail = (reason: AppointmentFailure): AppointmentResult => ({ ok: false, reason, message: FAILURES[reason] });

async function checkSlot(tenantId: string, doctorId: string, date: string, time: string, now: Date) {
  if (!isValidDate(date) || !isValidTime(time) || date > addDays(todayInRiyadh(now), MAX_DAYS_AHEAD)) return { failure: "invalid" as const };
  const doctor = await getDoctor(tenantId, doctorId);
  if (!doctor || !doctor.active) return { failure: "no_doctor" as const };
  if (isPastSlot(date, time, now)) return { failure: "past" as const };
  if (!slotsOfDay(doctor, date).includes(time)) return { failure: "not_a_slot" as const };
  return { doctor };
}

type Db = Pick<typeof prisma, "$queryRaw" | "$executeRaw">;
/** Runs the check-and-write as one step: a per-(workspace, day) lock on Postgres; SQLite has a single writer. */
async function locked<T>(tenantId: string, date: string, work: (tx: Db) => Promise<T>): Promise<T> {
  if (!IS_POSTGRES) return work(prisma);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(hashtext(${`${tenantId}:${date}`}))) AS locked`;
    return work(tx);
  }, { maxWait: 10_000, timeout: 20_000 });
}

/** Whether the same patient (same phone and same name) already holds a time that overlaps. A parent may book their children from one phone. */
async function patientBusy(tx: Db, tenantId: string, input: { date: string; start: number; end: number; phone: string; name: string; ignoreId: string }) {
  if (!input.phone) return false;
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM crm_visits WHERE tenant_id = ${tenantId} AND visit_date = ${input.date} AND status IN ('محجوز', 'تم الحضور') AND id <> ${input.ignoreId} AND customer_phone = ${input.phone} AND customer_name = ${input.name} AND start_minute >= 0 AND start_minute < ${input.end} AND start_minute + duration > ${input.start} LIMIT 1`;
  return Boolean(rows[0]);
}

export type AppointmentInput = {
  tenantId: string;
  doctorId: string;
  date: string;
  time: string;
  patientName?: string;
  patientPhone?: string;
  conversationId?: string;
  bookedBy: string;
  employee?: string;
  notes?: string;
  now?: Date;
};

/**
 * Books a slot. The "is it free" test is part of the INSERT itself, so two bookings racing for the same time
 * can never both succeed, whether they overlap exactly or partly (a doctor whose slot length changed).
 */
export async function bookAppointment(input: AppointmentInput): Promise<AppointmentResult> {
  const now = input.now ?? new Date();
  const name = clean(input.patientName, 100);
  const phone = clean(input.patientPhone, 30);
  if (!name && !phone) return fail("no_patient");
  const checked = await checkSlot(input.tenantId, input.doctorId, input.date, input.time, now);
  if (!checked.doctor) return fail(checked.failure);
  const doctor = checked.doctor;
  const id = `visit-${randomUUID()}`;
  const stamp = now.toISOString();
  const start = minutesOf(input.time);
  const end = start + doctor.slotMinutes;
  const conversationId = input.conversationId ?? "";
  const bookedBy = input.bookedBy.slice(0, 100);
  const employee = (input.employee ?? "").slice(0, 100);
  const notes = (input.notes ?? "").slice(0, 500);

  const outcome = await locked(input.tenantId, input.date, async (tx) => {
    if (await patientBusy(tx, input.tenantId, { date: input.date, start, end, phone, name, ignoreId: "" })) return "patient_busy" as const;
    const inserted = await tx.$executeRaw`INSERT INTO crm_visits (id, tenant_id, conversation_id, customer_name, customer_phone, visit_date, visit_time, status, booked_by, employee, notes, created_at, updated_at, doctor_id, doctor_name, start_minute, duration)
      SELECT ${id}, ${input.tenantId}, ${conversationId}, ${name}, ${phone}, ${input.date}, ${input.time}, 'محجوز', ${bookedBy}, ${employee}, ${notes}, ${stamp}, ${stamp}, ${doctor.id}, ${doctor.name}, CAST(${start} AS INTEGER), CAST(${doctor.slotMinutes} AS INTEGER)
      WHERE NOT EXISTS (SELECT 1 FROM crm_visits WHERE tenant_id = ${input.tenantId} AND doctor_id = ${doctor.id} AND visit_date = ${input.date} AND status IN ('محجوز', 'تم الحضور') AND start_minute < ${end} AND start_minute + duration > ${start})`;
    return Number(inserted) === 1 ? ("booked" as const) : ("taken" as const);
  });
  if (outcome !== "booked") return fail(outcome);
  const visit = (await getAppointment(input.tenantId, id))!;
  await recordLeadEvent({ tenantId: input.tenantId, conversationId, kind: "visit", text: `حجز موعد ${appointmentLabel(visit)}`, actor: bookedBy });
  await announce(input.tenantId, "appointment.booked", visit);
  return { ok: true, visit };
}

/** Moves a booked appointment to another slot (possibly another doctor). The old time is freed only if the new one is taken successfully. */
export async function moveAppointment(input: { tenantId: string; visitId: string; doctorId: string; date: string; time: string; actor: string; now?: Date }): Promise<AppointmentResult> {
  const now = input.now ?? new Date();
  const current = await getAppointment(input.tenantId, input.visitId);
  if (!current || current.status !== "محجوز") return fail("not_found");
  const checked = await checkSlot(input.tenantId, input.doctorId, input.date, input.time, now);
  if (!checked.doctor) return fail(checked.failure);
  const doctor = checked.doctor;
  const start = minutesOf(input.time);
  const end = start + doctor.slotMinutes;

  const outcome = await locked(input.tenantId, input.date, async (tx) => {
    if (await patientBusy(tx, input.tenantId, { date: input.date, start, end, phone: current.customerPhone, name: current.customerName, ignoreId: current.id })) return "patient_busy" as const;
    // The new time resets the reminder and the confirmation: they were about the old time.
    const updated = await tx.$executeRaw`UPDATE crm_visits SET doctor_id = ${doctor.id}, doctor_name = ${doctor.name}, visit_date = ${input.date}, visit_time = ${input.time}, start_minute = CAST(${start} AS INTEGER), duration = CAST(${doctor.slotMinutes} AS INTEGER), confirmed_at = '', updated_at = ${now.toISOString()}
      WHERE id = ${current.id} AND tenant_id = ${input.tenantId} AND status = 'محجوز'
      AND NOT EXISTS (SELECT 1 FROM crm_visits AS other WHERE other.tenant_id = ${input.tenantId} AND other.doctor_id = ${doctor.id} AND other.visit_date = ${input.date} AND other.status IN ('محجوز', 'تم الحضور') AND other.id <> ${current.id} AND other.start_minute < ${end} AND other.start_minute + other.duration > ${start})`;
    return Number(updated) === 1 ? ("moved" as const) : ("taken" as const);
  });
  if (outcome !== "moved") return fail(outcome);
  // The reminder columns belong to lib/crm-visit-reminders.ts and exist only once it has run.
  await prisma.$executeRaw`UPDATE crm_visits SET reminded_at = '', reminder_tries = 0 WHERE id = ${current.id} AND tenant_id = ${input.tenantId}`.catch(() => undefined);
  const visit = (await getAppointment(input.tenantId, current.id))!;
  await recordLeadEvent({ tenantId: input.tenantId, conversationId: visit.conversationId, kind: "visit", text: `نقل الموعد من ${appointmentLabel(current)} إلى ${appointmentLabel(visit)}`, actor: input.actor });
  await announce(input.tenantId, "appointment.updated", visit);
  return { ok: true, visit };
}

/** The patient said they will come. */
export async function confirmAppointment(tenantId: string, visitId: string, now: Date = new Date()): Promise<AppointmentResult> {
  const current = await getAppointment(tenantId, visitId);
  if (!current || current.status !== "محجوز") return fail("not_found");
  if (!current.confirmedAt) {
    await prisma.$executeRaw`UPDATE crm_visits SET confirmed_at = ${now.toISOString()}, updated_at = ${now.toISOString()} WHERE id = ${visitId} AND tenant_id = ${tenantId}`;
    await recordLeadEvent({ tenantId, conversationId: current.conversationId, kind: "visit", text: `أكد المراجع حضور الموعد ${appointmentLabel(current)}`, actor: "المراجع" });
  }
  return { ok: true, visit: (await getAppointment(tenantId, visitId))! };
}

export function appointmentLabel(visit: Pick<Visit, "date" | "time" | "doctorName">): string {
  return `يوم ${visit.date} الساعة ${visit.time}${visit.doctorName ? ` مع ${visit.doctorName}` : ""}`;
}

/** What an outside system (webhooks, the public API) may know about an appointment: never anything from the medical file or the notes. */
export function publicAppointment(visit: Visit) {
  return { id: visit.id, doctorId: visit.doctorId, doctorName: visit.doctorName, date: visit.date, time: visit.time, durationMinutes: visit.duration, status: visit.status, confirmed: Boolean(visit.confirmedAt), patientName: visit.customerName, patientPhone: visit.customerPhone, conversationId: visit.conversationId };
}

/** Tells the workspace's webhooks. Never throws: an outside system being down must not undo a booking. */
export async function announce(tenantId: string, event: "appointment.booked" | "appointment.updated", visit: Visit) {
  try {
    const { triggerWebhookEvent } = await import("./webhooks");
    await triggerWebhookEvent(tenantId, event, publicAppointment(visit));
  } catch (error) {
    console.error("Appointment webhook failed", error);
  }
}
