import type { NextRequest } from "next/server";
import { prisma } from "./prisma";
import { getAppOrigin } from "./app-url";
import { decryptSecret, encryptSecret } from "./secret-storage";
import { ensureMeetingTables } from "./meeting-tables";
import { meetingStart } from "./meeting-schedule";

// The team's Google account, used to give every booked meeting its own Google Meet link and to put it in the team's
// calendar. Platform-wide: one account, connected by a team manager from the meetings page.

export const MEETING_GOOGLE_SCOPE = "https://www.googleapis.com/auth/calendar.events";
const EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const TIMEOUT = 15_000;

export function meetingGoogleClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function meetingGoogleRedirectUri(request: NextRequest) {
  return `${getAppOrigin(request)}/api/admin/meetings/google/callback`;
}

type Stored = { email: string; refreshToken: string; needsReconnect?: boolean };

async function readConnection(): Promise<Stored | null> {
  await ensureMeetingTables();
  const rows = await prisma.$queryRaw<Array<{ settings: string }>>`SELECT settings FROM meeting_settings WHERE id = 'google' LIMIT 1`;
  if (!rows[0]) return null;
  try {
    const value = JSON.parse(rows[0].settings) as Stored;
    return value.refreshToken ? value : null;
  } catch {
    return null;
  }
}

async function writeConnection(value: Stored) {
  await ensureMeetingTables();
  const text = JSON.stringify(value);
  const now = new Date().toISOString();
  await prisma.$executeRaw`INSERT INTO meeting_settings (id, settings, updated_at) VALUES ('google', ${text}, ${now}) ON CONFLICT (id) DO UPDATE SET settings = ${text}, updated_at = ${now}`;
}

/** What the admin page shows. Never includes a token. */
export async function getGoogleStatus() {
  const stored = await readConnection();
  return { available: Boolean(meetingGoogleClient()), connected: Boolean(stored) && !stored?.needsReconnect, email: stored?.email ?? "", needsReconnect: Boolean(stored?.needsReconnect) };
}

export async function saveGoogleConnection(refreshToken: string, email: string) {
  await writeConnection({ email, refreshToken: encryptSecret(refreshToken) });
}

/**
 * Forgets the account. The grant is not revoked at Google: revoking would also end the same Google account's other
 * connections to Linkly (its mailbox or channel), which use the same client.
 */
export async function removeGoogleConnection() {
  await ensureMeetingTables();
  await prisma.$executeRaw`DELETE FROM meeting_settings WHERE id = 'google'`;
}

async function accessToken(): Promise<string> {
  const client = meetingGoogleClient();
  const stored = await readConnection();
  if (!client || !stored) throw new Error("Google Calendar is not connected");
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(TIMEOUT),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: client.clientId, client_secret: client.clientSecret, refresh_token: decryptSecret(stored.refreshToken), grant_type: "refresh_token" })
  });
  const payload = await response.json().catch(() => null) as { access_token?: string; error?: string } | null;
  if (!response.ok || !payload?.access_token) {
    // The account withdrew the permission: the admin page asks to connect again.
    if (payload?.error === "invalid_grant") await writeConnection({ ...stored, needsReconnect: true });
    throw new Error(`Google token refresh failed: ${payload?.error ?? response.status}`);
  }
  return payload.access_token;
}

type CalendarEvent = { id?: string; hangoutLink?: string; conferenceData?: { entryPoints?: Array<{ entryPointType?: string; uri?: string }> }; error?: { message?: string } };
const meetLink = (event: CalendarEvent) => event.hangoutLink || event.conferenceData?.entryPoints?.find((point) => point.entryPointType === "video")?.uri || "";

export type MeetEventInput = { id: string; date: string; time: string; durationMinutes: number; name: string; email: string; phone: string; company: string; note: string };

/** Puts the meeting in the team's calendar with its own Google Meet room. Throws when Google does not give one. */
export async function createMeetEvent(meeting: MeetEventInput): Promise<{ eventId: string; link: string }> {
  const token = await accessToken();
  const start = meetingStart(meeting.date, meeting.time);
  const end = new Date(start.getTime() + meeting.durationMinutes * 60_000);
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  // sendUpdates=none: the visitor gets Linkly's own confirmation email, not a second one from Google.
  const response = await fetch(`${EVENTS}?conferenceDataVersion=1&sendUpdates=none`, {
    method: "POST",
    signal: AbortSignal.timeout(TIMEOUT),
    headers,
    body: JSON.stringify({
      summary: `اجتماع لنكلي: ${meeting.name}${meeting.company ? ` (${meeting.company})` : ""}`,
      description: [`الجوال: ${meeting.phone}`, `البريد: ${meeting.email}`, meeting.note].filter(Boolean).join("\n"),
      start: { dateTime: start.toISOString(), timeZone: "Asia/Riyadh" },
      end: { dateTime: end.toISOString(), timeZone: "Asia/Riyadh" },
      attendees: [{ email: meeting.email, displayName: meeting.name }],
      conferenceData: { createRequest: { requestId: meeting.id, conferenceSolutionKey: { type: "hangoutsMeet" } } }
    })
  });
  let event = await response.json().catch(() => null) as CalendarEvent | null;
  if (!response.ok || !event?.id) throw new Error(`Google Calendar refused the event: ${event?.error?.message ?? response.status}`);
  const eventId = event.id;
  // The room is occasionally still being made when the event comes back.
  for (let attempt = 0; !meetLink(event) && attempt < 3; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const read = await fetch(`${EVENTS}/${encodeURIComponent(eventId)}`, { headers, signal: AbortSignal.timeout(TIMEOUT) });
    event = (await read.json().catch(() => null) as CalendarEvent | null) ?? event;
  }
  const link = meetLink(event);
  if (!link) {
    await deleteMeetEvent(eventId);
    throw new Error("Google did not create a Meet link");
  }
  return { eventId, link };
}

/** Takes a cancelled meeting out of the calendar. Best-effort. */
export async function deleteMeetEvent(eventId: string): Promise<boolean> {
  try {
    const token = await accessToken();
    const response = await fetch(`${EVENTS}/${encodeURIComponent(eventId)}?sendUpdates=none`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT) });
    return response.ok || response.status === 410;
  } catch (error) {
    console.error("[meetings] could not remove the calendar event", { eventId, error });
    return false;
  }
}
