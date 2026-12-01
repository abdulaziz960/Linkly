import { NextRequest } from "next/server";
import { BOOKING_MESSAGES, bookMeeting, openMeetingDays, type BookingInput } from "../../../lib/meeting-store";
import { notifyMeetingBooked } from "../../../lib/meeting-notify";
import { consumeRateLimit, requestIdentifier } from "../../../lib/rate-limit";
import { isTrustedOrigin } from "../../../lib/origin-guard";
import { jsonError, jsonOk } from "../_utils/json";

export const runtime = "nodejs";

/** The days and times still open for a meeting with the team. Public. */
export async function GET() {
  return jsonOk({ days: await openMeetingDays() });
}

/** Books a meeting. Public: guarded by origin, a hidden field, and limits per visitor and overall (each booking sends email). */
export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const body = (await request.json().catch(() => null)) as (BookingInput & { website?: unknown }) | null;
  if (!body) return jsonError("طلب غير صالح", 400);
  const lang = body.lang === "en" ? "en" : "ar";
  // The hidden field is filled only by bots.
  if (body.website) return jsonOk({ date: "", time: "", emailed: false, hasLink: false, link: "" });
  const tooMany = lang === "en" ? "Too many attempts. Try again later." : "محاولات كثيرة. حاول مرة أخرى لاحقًا.";
  const own = await consumeRateLimit("meeting", requestIdentifier(request, String(body.email ?? "").toLowerCase()), 5, 60 * 60 * 1000);
  if (!own.allowed) return jsonError(tooMany, 429);
  const all = await consumeRateLimit("meeting-all", "all", 40, 60 * 60 * 1000);
  if (!all.allowed) return jsonError(tooMany, 429);

  const result = await bookMeeting(body);
  if (!result.ok) return jsonError(BOOKING_MESSAGES[result.reason][lang], result.reason === "taken" || result.reason === "already" ? 409 : 400);
  const sent = await notifyMeetingBooked(result.meeting);
  // The link travels by email; it is shown on the page only when that email could not be sent.
  return jsonOk({ date: result.meeting.date, time: result.meeting.time, emailed: sent.visitor, hasLink: Boolean(sent.link), link: sent.visitor ? "" : sent.link });
}
