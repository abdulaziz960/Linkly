import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MEETING_SETTINGS, availableDays, cleanMeetingSettings, meetingTimeLabel } from "../lib/meeting-schedule";

const testDbPath = join(process.cwd(), "tests", ".tmp-meetings.db");
const requirePlatformAdmin = vi.fn();
const recordAdminAction = vi.fn();
const booked = vi.fn();
const cancelled = vi.fn();
vi.mock("../lib/admin-auth", () => ({ requirePlatformAdmin: (...a: unknown[]) => requirePlatformAdmin(...a) }));
vi.mock("../lib/admin-audit", () => ({ recordAdminAction: (...a: unknown[]) => recordAdminAction(...a) }));
vi.mock("../lib/meeting-notify", () => ({ notifyMeetingBooked: (...a: unknown[]) => booked(...a), notifyMeetingCancelled: (...a: unknown[]) => cancelled(...a) }));

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});
afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

// Sunday 6 December 2026, 08:00 in Riyadh.
const NOW = new Date("2026-12-06T05:00:00Z");
const settings = { ...DEFAULT_MEETING_SETTINGS, enabled: true, perDay: 2, daysAhead: 7, noticeHours: 3 };

describe("the times offered to a visitor", () => {
  it("offers nothing until the team opens booking", () => {
    expect(availableDays(DEFAULT_MEETING_SETTINGS, [], NOW)).toEqual([]);
  });

  it("keeps to working days, the notice period, holidays and the daily maximum", () => {
    const days = availableDays({ ...settings, closedDates: ["2026-12-08"] }, [{ date: "2026-12-07", time: "10:00" }, { date: "2026-12-07", time: "11:00" }], NOW);
    const dates = days.map((day) => day.date);
    // Friday and Saturday are off, the 8th is a holiday, the 7th is full.
    expect(dates).toEqual(["2026-12-06", "2026-12-09", "2026-12-10", "2026-12-13"]);
    // Three hours' notice from 08:00 leaves nothing before 11:00 today (11:00 itself is not after 08:00 + 3h).
    expect(days[0].times).toEqual(["13:00", "14:00", "15:00"]);
  });

  it("checks the settings it is given", () => {
    expect(cleanMeetingSettings({ ...settings, weekdays: [] }).ok).toBe(false);
    expect(cleanMeetingSettings({ ...settings, times: ["25:00"] }).ok).toBe(false);
    expect(cleanMeetingSettings({ ...settings, perDay: 0 }).ok).toBe(false);
    const cleaned = cleanMeetingSettings({ ...settings, times: ["14:00", "10:00", "14:00"], closedDates: ["2026-02-30", "2026-12-01"] });
    expect(cleaned.ok && cleaned.settings.times).toEqual(["10:00", "14:00"]);
    expect(cleaned.ok && cleaned.settings.closedDates).toEqual(["2026-12-01"]);
    expect(meetingTimeLabel("13:00", "ar")).toBe("1:00 م");
  });
});

const visitor = (n: number, extra: Record<string, unknown> = {}) => ({ date: "2026-12-09", time: "10:00", name: `زائر ${n}`, email: `v${n}@example.com`, phone: "0501234567", ...extra });

describe("booking", () => {
  it("books a free time once, and stops at the daily maximum", async () => {
    const { bookMeeting, saveMeetingSettings, openMeetingDays, setMeetingStatus } = await import("../lib/meeting-store");
    expect((await saveMeetingSettings(settings)).ok).toBe(true);
    const first = await bookMeeting(visitor(1), NOW);
    expect(first.ok).toBe(true);
    expect(await bookMeeting(visitor(2), NOW)).toEqual({ ok: false, reason: "taken" });
    expect(await bookMeeting(visitor(1, { time: "11:00" }), NOW)).toEqual({ ok: false, reason: "already" });
    expect((await bookMeeting(visitor(2, { time: "11:00" }), NOW)).ok).toBe(true);
    // Two a day: a third time on that day is refused although nobody holds it.
    expect(await bookMeeting(visitor(3, { time: "13:00" }), NOW)).toEqual({ ok: false, reason: "taken" });
    expect((await openMeetingDays(NOW)).map((day) => day.date)).not.toContain("2026-12-09");

    // Cancelling frees the time and the place.
    if (!first.ok) throw new Error("unreachable");
    expect((await setMeetingStatus(first.meeting.id, "cancelled"))?.changed).toBe(true);
    expect((await bookMeeting(visitor(3), NOW)).ok).toBe(true);
    // The old one cannot come back onto a time now held by someone else.
    expect(await setMeetingStatus(first.meeting.id, "booked")).toBeNull();
  });

  it("refuses bad details, and a link in the name", async () => {
    const { bookMeeting } = await import("../lib/meeting-store");
    const at = { date: "2026-12-10" };
    expect(await bookMeeting(visitor(9, { ...at, name: "زيارة www.spam.com" }), NOW)).toEqual({ ok: false, reason: "name" });
    expect(await bookMeeting(visitor(9, { ...at, email: "not-an-email" }), NOW)).toEqual({ ok: false, reason: "email" });
    expect(await bookMeeting(visitor(9, { ...at, phone: "12" }), NOW)).toEqual({ ok: false, reason: "phone" });
    expect(await bookMeeting(visitor(9, { date: "2026-12-11" }), NOW)).toEqual({ ok: false, reason: "taken" });
    expect(await bookMeeting(visitor(9, { date: "soon" }), NOW)).toEqual({ ok: false, reason: "invalid" });
  });
});

const LINK = "https://meet.google.com/abc-defg-hij";
const request = (url: string, method: string, body: unknown, headers: Record<string, string> = {}) => new NextRequest(`http://localhost${url}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("the routes", () => {
  beforeEach(() => {
    requirePlatformAdmin.mockReset().mockResolvedValue({ id: "a", name: "Admin" });
    booked.mockReset().mockResolvedValue({ team: true, visitor: true, link: LINK });
    cancelled.mockReset().mockResolvedValue(true);
  });

  it("emails the booking, ignores bots and refuses another origin", async () => {
    const { POST, GET } = await import("../app/api/meetings/route");
    const { saveMeetingSettings, listMeetings } = await import("../lib/meeting-store");
    await saveMeetingSettings({ ...settings, daysAhead: 60, noticeHours: 0, perDay: 5 });
    const open = ((await (await GET()).json()) as { data: { days: Array<{ date: string; times: string[] }> } }).data.days.at(-1)!;
    const body = visitor(20, { date: open.date, time: open.times[0] });

    expect((await POST(request("/api/meetings", "POST", body, { Origin: "https://evil.example.com" }))).status).toBe(403);
    const before = (await listMeetings()).length;
    expect((await POST(request("/api/meetings", "POST", { ...body, website: "x" }))).status).toBe(200);
    expect((await listMeetings()).length).toBe(before);
    expect(booked).not.toHaveBeenCalled();

    const response = await POST(request("/api/meetings", "POST", body));
    expect(response.status).toBe(200);
    expect(booked).toHaveBeenCalledWith(expect.objectContaining({ email: "v20@example.com", date: open.date }));
    // Emailed: the page is not given the link. Not emailed: it is.
    expect(((await response.json()) as { data: { link: string; hasLink: boolean } }).data).toMatchObject({ hasLink: true, link: "" });
    booked.mockResolvedValue({ team: true, visitor: false, link: LINK });
    const unsent = await POST(request("/api/meetings", "POST", visitor(21, { date: open.date, time: open.times[1] })));
    expect(((await unsent.json()) as { data: { link: string } }).data.link).toBe(LINK);
  });

  it("lets only the clients permission manage meetings, and emails on cancel", async () => {
    const admin = await import("../app/api/admin/meetings/route");
    const { listMeetings } = await import("../lib/meeting-store");
    requirePlatformAdmin.mockResolvedValue(null);
    expect((await admin.GET()).status).toBe(403);
    expect((await admin.PUT(request("/api/admin/meetings", "PUT", settings))).status).toBe(403);
    expect(requirePlatformAdmin).toHaveBeenCalledWith("clients");

    requirePlatformAdmin.mockResolvedValue({ id: "a", name: "Admin" });
    const meeting = (await listMeetings()).find((item) => item.status === "booked")!;
    const done = await admin.PATCH(request("/api/admin/meetings", "PATCH", { id: meeting.id, status: "cancelled" }));
    expect(done.status).toBe(200);
    expect(cancelled).toHaveBeenCalledTimes(1);
    // Cancelling twice does not email twice.
    await admin.PATCH(request("/api/admin/meetings", "PATCH", { id: meeting.id, status: "cancelled" }));
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect((await admin.PATCH(request("/api/admin/meetings", "PATCH", { id: meeting.id, status: "maybe" }))).status).toBe(400);
  });
});
