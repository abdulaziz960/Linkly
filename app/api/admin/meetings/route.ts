import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../lib/admin-audit";
import { getMeetingSettings, listMeetings, saveMeetingSettings, setMeetingStatus, type MeetingStatus } from "../../../../lib/meeting-store";
import { notifyMeetingCancelled } from "../../../../lib/meeting-notify";
import { getGoogleStatus } from "../../../../lib/meeting-google";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

export async function GET() {
  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const [settings, meetings, google] = await Promise.all([getMeetingSettings(), listMeetings(), getGoogleStatus()]);
  return jsonOk({ settings, meetings, google });
}

/** Saves the schedule: which days and times are offered and how many meetings a day are accepted. */
export async function PUT(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  // Every booking is promised its own link, so booking cannot open without the calendar that makes them.
  if (body?.enabled === true && !(await getGoogleStatus()).connected) return jsonError("اربط حساب Google قبل فتح الحجز", 400);
  const result = await saveMeetingSettings(body);
  if (!result.ok) return jsonError(result.error, 400);
  await recordAdminAction(admin, "update-meeting-settings", { type: "meetings", id: "settings" }, JSON.stringify({ enabled: result.settings.enabled, perDay: result.settings.perDay }));
  return jsonOk({ settings: result.settings });
}

/** `{ id, status: "booked" | "done" | "cancelled" }`. Cancelling emails the visitor and frees the time. */
export async function PATCH(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const body = (await request.json().catch(() => null)) as { id?: unknown; status?: unknown } | null;
  const status = body?.status;
  if (typeof body?.id !== "string" || (status !== "booked" && status !== "done" && status !== "cancelled")) return jsonError("طلب غير صالح", 400);
  const result = await setMeetingStatus(body.id, status as MeetingStatus);
  if (!result) return jsonError("تعذر تغيير الموعد: إما غير موجود أو حُجز وقته لشخص آخر", 409);
  let emailed = false;
  if (result.changed) {
    if (status === "cancelled") emailed = await notifyMeetingCancelled({ ...result.meeting, eventId: result.eventId });
    await recordAdminAction(admin, "update-meeting", { type: "meetings", id: result.meeting.id }, JSON.stringify({ subject: result.meeting.name, status }));
  }
  return jsonOk({ meeting: result.meeting, emailed });
}
