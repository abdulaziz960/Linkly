import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { isPostgresDatabase } from "./database";
import { ensureMeetingTables as ensureTables } from "./meeting-tables";
import { DEFAULT_MEETING_SETTINGS, availableDays, cleanMeetingSettings, isMeetingDate, isMeetingTime, riyadhDate, type DaySlots, type MeetingSettings } from "./meeting-schedule";

// Meetings visitors book with the Linkly team from the public site. Platform-wide (no workspace): one schedule, one list.

export type MeetingStatus = "booked" | "done" | "cancelled";
export type Meeting = {
  id: string;
  date: string;
  time: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  note: string;
  lang: "ar" | "en";
  /** The meeting's own Google Meet link; empty until it is made. */
  link: string;
  status: MeetingStatus;
  createdAt: string;
};

type Row = { id: string; meet_date: string; meet_time: string; name: string; email: string; phone: string; company: string; note: string; lang: string; link: string; status: string; created_at: string };
const toMeeting = (row: Row): Meeting => ({
  id: row.id, date: row.meet_date, time: row.meet_time, name: row.name, email: row.email, phone: row.phone, company: row.company, note: row.note,
  lang: row.lang === "en" ? "en" : "ar", link: row.link, status: row.status === "done" || row.status === "cancelled" ? row.status : "booked", createdAt: row.created_at
});

export async function getMeetingSettings(): Promise<MeetingSettings> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ settings: string }>>`SELECT settings FROM meeting_settings WHERE id = 'main' LIMIT 1`;
  if (!rows[0]) return DEFAULT_MEETING_SETTINGS;
  try {
    const cleaned = cleanMeetingSettings(JSON.parse(rows[0].settings));
    return cleaned.ok ? cleaned.settings : DEFAULT_MEETING_SETTINGS;
  } catch {
    return DEFAULT_MEETING_SETTINGS;
  }
}

export async function saveMeetingSettings(input: unknown): Promise<{ ok: true; settings: MeetingSettings } | { ok: false; error: string }> {
  const cleaned = cleanMeetingSettings(input);
  if (!cleaned.ok) return cleaned;
  await ensureTables();
  const value = JSON.stringify(cleaned.settings);
  const now = new Date().toISOString();
  await prisma.$executeRaw`INSERT INTO meeting_settings (id, settings, updated_at) VALUES ('main', ${value}, ${now}) ON CONFLICT (id) DO UPDATE SET settings = ${value}, updated_at = ${now}`;
  return cleaned;
}

export async function getMeeting(id: string): Promise<Meeting | null> {
  await ensureTables();
  const row = (await prisma.$queryRaw<Row[]>`SELECT id, meet_date, meet_time, name, email, phone, company, note, lang, link, status, created_at FROM meeting_bookings WHERE id = ${id} LIMIT 1`)[0];
  return row ? toMeeting(row) : null;
}

/** Records the meeting's calendar event and link, once. False when it already has one. */
export async function setMeetingEvent(id: string, eventId: string, link: string): Promise<boolean> {
  await ensureTables();
  return Number(await prisma.$executeRaw`UPDATE meeting_bookings SET event_id = ${eventId}, link = ${link} WHERE id = ${id} AND link = ''`) === 1;
}

/** Meetings from a date on (all of them without one), soonest first. */
export async function listMeetings(fromDate = ""): Promise<Meeting[]> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Row[]>`SELECT id, meet_date, meet_time, name, email, phone, company, note, lang, link, status, created_at FROM meeting_bookings WHERE meet_date >= ${fromDate} ORDER BY meet_date ASC, meet_time ASC LIMIT 1000`;
  return rows.map(toMeeting);
}

export async function openMeetingDays(now: Date = new Date()): Promise<DaySlots[]> {
  const [settings, meetings] = await Promise.all([getMeetingSettings(), listMeetings(riyadhDate(now))]);
  return availableDays(settings, meetings.filter((meeting) => meeting.status !== "cancelled"), now);
}

export type BookingInput = { date?: unknown; time?: unknown; name?: unknown; email?: unknown; phone?: unknown; company?: unknown; note?: unknown; lang?: unknown };
export type BookingFailure = "invalid" | "name" | "email" | "phone" | "taken" | "already";
export const BOOKING_MESSAGES: Record<BookingFailure, { ar: string; en: string }> = {
  invalid: { ar: "اختر اليوم والوقت", en: "Choose a day and a time" },
  name: { ar: "اكتب اسمك (بدون روابط)", en: "Write your name (without links)" },
  email: { ar: "أدخل بريدًا إلكترونيًا صحيحًا", en: "Enter a valid email address" },
  phone: { ar: "أدخل رقم جوال صحيحًا", en: "Enter a valid phone number" },
  taken: { ar: "هذا الوقت لم يعد متاحًا، اختر وقتًا آخر", en: "That time is no longer available, choose another" },
  already: { ar: "لديك موعد قادم محجوز بهذا البريد", en: "This email already has an upcoming meeting" }
};

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");

export async function bookMeeting(input: BookingInput, now: Date = new Date()): Promise<{ ok: true; meeting: Meeting } | { ok: false; reason: BookingFailure }> {
  const date = input.date;
  const time = input.time;
  if (!isMeetingDate(date) || !isMeetingTime(time)) return { ok: false, reason: "invalid" };
  // The name appears in the confirmation email sent to the address given, so it may not carry a link.
  const name = text(input.name, 80);
  if (name.length < 2 || /:\/\/|www\.|\.(com|net|org|ru|io|sa)\b/i.test(name)) return { ok: false, reason: "name" };
  const email = text(input.email, 254).toLowerCase();
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]{2,}$/.test(email)) return { ok: false, reason: "email" };
  const phone = text(input.phone, 30).replace(/[\s()-]/g, "");
  if (!/^\+?\d{8,15}$/.test(phone)) return { ok: false, reason: "phone" };
  const company = text(input.company, 120);
  const note = text(input.note, 600);
  const lang = input.lang === "en" ? "en" : "ar";
  await ensureTables();
  const settings = await getMeetingSettings();

  type Db = Pick<typeof prisma, "$queryRaw" | "$executeRaw">;
  const write = async (db: Db): Promise<{ ok: true; meeting: Meeting } | { ok: false; reason: BookingFailure }> => {
    const today = riyadhDate(now);
    const upcoming = await db.$queryRaw<Row[]>`SELECT id, meet_date, meet_time, name, email, phone, company, note, lang, link, status, created_at FROM meeting_bookings WHERE meet_date >= ${today} AND status <> 'cancelled'`;
    if (upcoming.some((row) => row.email === email && row.status === "booked")) return { ok: false, reason: "already" };
    const open = availableDays(settings, upcoming.map((row) => ({ date: row.meet_date, time: row.meet_time })), now);
    if (!open.some((day) => day.date === date && day.times.includes(time))) return { ok: false, reason: "taken" };
    const meeting: Meeting = { id: `meet-${randomUUID()}`, date, time, name, email, phone, company, note, lang, link: "", status: "booked", createdAt: now.toISOString() };
    const added = Number(await db.$executeRaw`INSERT INTO meeting_bookings (id, meet_date, meet_time, name, email, phone, company, note, lang, link, status, created_at) VALUES (${meeting.id}, ${date}, ${time}, ${name}, ${email}, ${phone}, ${company}, ${note}, ${lang}, ${meeting.link}, 'booked', ${meeting.createdAt}) ON CONFLICT DO NOTHING`);
    return added ? { ok: true, meeting } : { ok: false, reason: "taken" };
  };
  // One booking is checked and written at a time, so the daily maximum holds when two visitors book at once.
  // Postgres needs a lock for that; SQLite (tests) has a single writer.
  if (!isPostgresDatabase) return write(prisma);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(hashtext('linkly-meetings'))) AS locked`;
    return write(tx);
  }, { maxWait: 10_000, timeout: 20_000 });
}

/**
 * Marks a meeting held or cancelled (or booked again). Returns it with the calendar event it had, or null when there is
 * no such meeting or its time was taken meanwhile. A cancelled meeting loses its link, so a new one is made if it returns.
 */
export async function setMeetingStatus(id: string, status: MeetingStatus): Promise<{ meeting: Meeting; eventId: string; changed: boolean } | null> {
  await ensureTables();
  const read = async () => (await prisma.$queryRaw<Array<Row & { event_id: string }>>`SELECT id, meet_date, meet_time, name, email, phone, company, note, lang, link, event_id, status, created_at FROM meeting_bookings WHERE id = ${id} LIMIT 1`)[0];
  const current = await read();
  if (!current) return null;
  if (current.status === status) return { meeting: toMeeting(current), eventId: current.event_id, changed: false };
  try {
    const changed = Number(status === "cancelled"
      ? await prisma.$executeRaw`UPDATE meeting_bookings SET status = ${status}, link = '', event_id = '' WHERE id = ${id} AND status = ${current.status}`
      : await prisma.$executeRaw`UPDATE meeting_bookings SET status = ${status} WHERE id = ${id} AND status = ${current.status}`) === 1;
    return { meeting: toMeeting((await read())!), eventId: current.event_id, changed };
  } catch (error) {
    console.error("[meetings] could not change the status", error);
    return null;
  }
}
