import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-meeting-google.db");
const requirePlatformAdmin = vi.fn();
const email = vi.hoisted(() => ({ booked: vi.fn(), cancelled: vi.fn(), link: vi.fn() }));
vi.mock("../lib/admin-auth", () => ({ requirePlatformAdmin: (...a: unknown[]) => requirePlatformAdmin(...a) }));
vi.mock("../lib/admin-audit", () => ({ recordAdminAction: vi.fn() }));
vi.mock("../lib/email", () => ({ sendMeetingBookedEmails: email.booked, sendMeetingCancelledEmail: email.cancelled, sendMeetingLinkEmail: email.link }));

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-integration-key");
  vi.stubEnv("GOOGLE_CLIENT_ID", "client-id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "client-secret");
});
afterAll(async () => {
  vi.unstubAllGlobals();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

// A stand-in for Google: every event gets its own room.
const calls: Array<{ url: string; method: string; body: string }> = [];
let events = 0;
let google: "ok" | "revoked" | "down" = "ok";
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fakeGoogle = vi.fn(async (input: string | URL, init: RequestInit = {}) => {
  const url = String(input);
  const method = init.method ?? "GET";
  calls.push({ url, method, body: String(init.body ?? "") });
  if (url.startsWith("https://oauth2.googleapis.com/token")) {
    if (google === "revoked") return reply({ error: "invalid_grant" }, 400);
    if (String(init.body).includes("authorization_code")) {
      const id = `x.${Buffer.from(JSON.stringify({ email: "team@linklysa.io" })).toString("base64url")}.y`;
      return reply({ access_token: "at", refresh_token: "rt-secret", id_token: id, scope: String(init.body).includes("code=unticked") ? "openid email" : "openid email https://www.googleapis.com/auth/calendar.events" });
    }
    return reply({ access_token: "at" });
  }
  if (google === "down") return reply({ error: { message: "backend error" } }, 500);
  if (method === "DELETE") return new Response(null, { status: 204 });
  events += 1;
  return reply({ id: `event-${events}`, hangoutLink: `https://meet.google.com/room-${events}` });
});

beforeEach(() => {
  vi.stubGlobal("fetch", fakeGoogle);
  calls.length = 0;
  google = "ok";
  requirePlatformAdmin.mockReset().mockResolvedValue({ id: "a", name: "Admin" });
  email.booked.mockReset().mockResolvedValue({ team: true, visitor: true });
  email.cancelled.mockReset().mockResolvedValue(true);
  email.link.mockReset().mockResolvedValue(true);
});

const NOW = new Date("2026-12-06T05:00:00Z");
const settings = { enabled: true, weekdays: [0, 1, 2, 3, 4], times: ["10:00", "11:00", "13:00"], perDay: 3, daysAhead: 10, noticeHours: 1, durationMinutes: 45 };
const visitor = (n: number, time: string) => ({ date: "2026-12-09", time, name: `زائر ${n}`, email: `v${n}@example.com`, phone: "0501234567" });
const json = (url: string, method: string, body?: unknown) => new NextRequest(`http://localhost${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });

describe("connecting the team's Google account", () => {
  it("keeps booking closed until an account is connected", async () => {
    const { PUT } = await import("../app/api/admin/meetings/route");
    const refused = await PUT(json("/api/admin/meetings", "PUT", settings));
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toContain("اربط حساب Google");
  });

  it("is for a team manager, and asks Google for the calendar", async () => {
    const { GET } = await import("../app/api/admin/meetings/google/connect/route");
    requirePlatformAdmin.mockResolvedValue(null);
    expect((await GET(json("/api/admin/meetings/google/connect", "GET"))).headers.get("location")).toContain("google=forbidden");
    expect(requirePlatformAdmin).toHaveBeenCalledWith("team");
    requirePlatformAdmin.mockResolvedValue({ id: "a", name: "Admin" });
    const location = new URL((await GET(json("/api/admin/meetings/google/connect", "GET"))).headers.get("location")!);
    expect(location.host).toBe("accounts.google.com");
    expect(location.searchParams.get("scope")).toContain("calendar.events");
    expect(location.searchParams.get("access_type")).toBe("offline");
  });

  it("saves the account only with a matching state and the calendar permission, and never shows the token", async () => {
    const { GET } = await import("../app/api/admin/meetings/google/callback/route");
    const { getGoogleStatus } = await import("../lib/meeting-google");
    const back = (query: string, cookie = "s1") => GET(new NextRequest(`http://localhost/api/admin/meetings/google/callback?${query}`, { headers: { cookie: `linkly_meeting_google_state=${cookie}` } }));
    expect((await back("code=c&state=other")).headers.get("location")).toContain("google=failed");
    expect((await back("code=unticked&state=s1")).headers.get("location")).toContain("google=no-permission");
    expect((await getGoogleStatus()).connected).toBe(false);
    expect((await back("code=c&state=s1")).headers.get("location")).toContain("google=connected");
    const status = await getGoogleStatus();
    expect(status).toMatchObject({ connected: true, email: "team@linklysa.io" });
    expect(JSON.stringify(status)).not.toContain("rt-secret");
    const { prisma } = await import("../lib/prisma");
    const [row] = await prisma.$queryRaw<Array<{ settings: string }>>`SELECT settings FROM meeting_settings WHERE id = 'google'`;
    expect(row.settings).not.toContain("rt-secret");
  });
});

describe("a link of its own for every booking", () => {
  it("creates a Meet room per meeting, in the team's calendar, and emails it", async () => {
    const { saveMeetingSettings, bookMeeting, getMeeting } = await import("../lib/meeting-store");
    const { notifyMeetingBooked } = await import("../lib/meeting-notify");
    await saveMeetingSettings(settings);
    const links: string[] = [];
    for (const [n, time] of [[1, "10:00"], [2, "11:00"]] as const) {
      const booked = await bookMeeting(visitor(n, time), NOW);
      if (!booked.ok) throw new Error(booked.reason);
      links.push((await notifyMeetingBooked(booked.meeting)).link);
      expect((await getMeeting(booked.meeting.id))?.link).toBe(links.at(-1));
    }
    expect(new Set(links).size).toBe(2);
    expect(email.booked.mock.calls.map((call) => call[0].link)).toEqual(links);
    const created = calls.filter((call) => call.method === "POST" && call.url.includes("/calendar/v3/"));
    expect(created[0].url).toContain("conferenceDataVersion=1");
    const body = JSON.parse(created[0].body) as { start: { dateTime: string }; end: { dateTime: string }; attendees: Array<{ email: string }> };
    // 10:00 in Riyadh, 45 minutes.
    expect([body.start.dateTime, body.end.dateTime]).toEqual(["2026-12-09T07:00:00.000Z", "2026-12-09T07:45:00.000Z"]);
    expect(body.attendees).toEqual([expect.objectContaining({ email: "v1@example.com" })]);
  });

  it("keeps the booking when Google fails, and lets the team make the link later", async () => {
    const { bookMeeting, getMeeting } = await import("../lib/meeting-store");
    const { notifyMeetingBooked } = await import("../lib/meeting-notify");
    const { POST } = await import("../app/api/admin/meetings/link/route");
    google = "down";
    const booked = await bookMeeting(visitor(3, "13:00"), NOW);
    if (!booked.ok) throw new Error(booked.reason);
    expect((await notifyMeetingBooked(booked.meeting)).link).toBe("");
    expect((await POST(json("/api/admin/meetings/link", "POST", { id: booked.meeting.id }))).status).toBe(502);
    google = "ok";
    const made = await POST(json("/api/admin/meetings/link", "POST", { id: booked.meeting.id }));
    expect(made.status).toBe(200);
    expect((await getMeeting(booked.meeting.id))?.link).toContain("https://meet.google.com/room-");
    expect(email.link).toHaveBeenCalledTimes(1);
  });

  it("takes a cancelled meeting out of the calendar", async () => {
    const { listMeetings } = await import("../lib/meeting-store");
    const { PATCH } = await import("../app/api/admin/meetings/route");
    const meeting = (await listMeetings()).find((item) => item.link)!;
    expect((await PATCH(json("/api/admin/meetings", "PATCH", { id: meeting.id, status: "cancelled" }))).status).toBe(200);
    expect(calls.some((call) => call.method === "DELETE" && call.url.includes("/events/event-"))).toBe(true);
    expect((await listMeetings()).find((item) => item.id === meeting.id)?.link).toBe("");
  });

  it("asks to connect again when the permission was withdrawn, and closes booking on disconnect", async () => {
    const { createMeetEvent, getGoogleStatus } = await import("../lib/meeting-google");
    google = "revoked";
    await expect(createMeetEvent({ id: "m", date: "2026-12-09", time: "10:00", durationMinutes: 30, name: "ن", email: "a@b.co", phone: "0501234567", company: "", note: "" })).rejects.toThrow();
    expect(await getGoogleStatus()).toMatchObject({ connected: false, needsReconnect: true });
    const { DELETE } = await import("../app/api/admin/meetings/google/route");
    expect((await DELETE(json("/api/admin/meetings/google", "DELETE"))).status).toBe(200);
    const { getMeetingSettings } = await import("../lib/meeting-store");
    expect((await getMeetingSettings()).enabled).toBe(false);
    expect((await getGoogleStatus()).email).toBe("");
  });
});
