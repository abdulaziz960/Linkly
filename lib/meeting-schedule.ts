// Which meeting times a visitor can still take. Pure (no database), shared by the server, the public page and the admin page.
// All dates and times are Riyadh time.

export type MeetingSettings = {
  /** Booking is open to visitors only after the team turns it on. */
  enabled: boolean;
  /** How long a meeting lasts, in minutes (its length in the team's calendar). */
  durationMinutes: number;
  /** 0 = Sunday ... 6 = Saturday. */
  weekdays: number[];
  /** The meeting start times offered on a working day, "HH:MM". */
  times: string[];
  /** The most meetings accepted on one day. */
  perDay: number;
  /** How many days ahead a visitor may book. */
  daysAhead: number;
  /** The shortest notice before a meeting, in hours. */
  noticeHours: number;
  /** Days with no meetings (holidays), "YYYY-MM-DD". */
  closedDates: string[];
};

export const DEFAULT_MEETING_SETTINGS: MeetingSettings = {
  enabled: false,
  durationMinutes: 30,
  weekdays: [0, 1, 2, 3, 4],
  times: ["10:00", "11:00", "13:00", "14:00", "15:00"],
  perDay: 3,
  daysAhead: 14,
  noticeHours: 12,
  closedDates: []
};

export const WEEKDAY_NAMES = {
  ar: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
} as const;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isMeetingDate(value: unknown): value is string {
  return typeof value === "string" && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}
export function isMeetingTime(value: unknown): value is string {
  return typeof value === "string" && TIME.test(value);
}

const whole = (value: unknown, min: number, max: number, fallback: number) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

/** Settings as entered, brought into range. Returns the reason when they cannot offer any meeting. */
export function cleanMeetingSettings(input: unknown): { ok: true; settings: MeetingSettings } | { ok: false; error: string } {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const weekdays = Array.from(new Set(list(raw.weekdays).map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))).sort();
  const times = Array.from(new Set(list(raw.times).filter(isMeetingTime))).sort().slice(0, 48);
  if (!weekdays.length) return { ok: false, error: "اختر يوم عمل واحدًا على الأقل" };
  if (!times.length) return { ok: false, error: "أضف وقتًا واحدًا على الأقل" };
  const perDay = Math.trunc(Number(raw.perDay));
  if (!Number.isFinite(perDay) || perDay < 1 || perDay > 48) return { ok: false, error: "عدد المواعيد في اليوم من 1 إلى 48" };
  return {
    ok: true,
    settings: {
      enabled: raw.enabled === true,
      durationMinutes: whole(raw.durationMinutes, 15, 180, DEFAULT_MEETING_SETTINGS.durationMinutes),
      weekdays,
      times,
      perDay,
      daysAhead: whole(raw.daysAhead, 1, 90, DEFAULT_MEETING_SETTINGS.daysAhead),
      noticeHours: whole(raw.noticeHours, 0, 168, DEFAULT_MEETING_SETTINGS.noticeHours),
      closedDates: Array.from(new Set(list(raw.closedDates).filter(isMeetingDate))).sort().slice(0, 120)
    }
  };
}

export const riyadhDate = (now: Date) => new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
export const meetingStart = (date: string, time: string) => new Date(`${date}T${time}:00+03:00`);

export type DaySlots = { date: string; times: string[] };

/** The days that still have a time to offer. `taken` lists the booked (not cancelled) meetings. */
export function availableDays(settings: MeetingSettings, taken: Array<{ date: string; time: string }>, now: Date = new Date()): DaySlots[] {
  if (!settings.enabled) return [];
  const earliest = now.getTime() + settings.noticeHours * 3_600_000;
  const today = riyadhDate(now);
  const days: DaySlots[] = [];
  for (let offset = 0; offset <= settings.daysAhead; offset += 1) {
    const date = new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
    if (!settings.weekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) || settings.closedDates.includes(date)) continue;
    const booked = taken.filter((meeting) => meeting.date === date);
    if (booked.length >= settings.perDay) continue;
    const times = settings.times.filter((time) => meetingStart(date, time).getTime() > earliest && !booked.some((meeting) => meeting.time === time));
    if (times.length) days.push({ date, times });
  }
  return days;
}

/** "الأحد 6 ديسمبر 2026" / "Sunday, 6 December 2026". */
export function meetingDateLabel(date: string, lang: "ar" | "en"): string {
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

/** "2:00 م" / "2:00 PM". */
export function meetingTimeLabel(time: string, lang: "ar" | "en"): string {
  const hour = Number(time.slice(0, 2));
  const suffix = hour < 12 ? (lang === "ar" ? "ص" : "AM") : lang === "ar" ? "م" : "PM";
  return `${hour % 12 || 12}:${time.slice(3)} ${suffix}`;
}
