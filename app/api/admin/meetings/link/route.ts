import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { sendMeetingLink } from "../../../../../lib/meeting-notify";
import { getMeeting } from "../../../../../lib/meeting-store";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { jsonError, jsonOk } from "../../../_utils/json";

export const runtime = "nodejs";

/** `{ id }` - makes the meeting's Google Meet link when it has none, and emails it to the visitor. */
export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  if (!(await requirePlatformAdmin("clients"))) return jsonError("لا تملك صلاحية الوصول", 403);
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  const meeting = typeof body?.id === "string" ? await getMeeting(body.id) : null;
  if (!meeting || meeting.status !== "booked") return jsonError("الموعد غير موجود أو لم يعد محجوزًا", 404);
  const result = await sendMeetingLink(meeting);
  if (!result.meeting.link) return jsonError("تعذر إنشاء الرابط. تأكد من ربط حساب Google ثم حاول مرة أخرى.", 502);
  return jsonOk({ meeting: result.meeting, emailed: result.emailed });
}
