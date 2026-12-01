import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../../lib/admin-audit";
import { getGoogleStatus, removeGoogleConnection } from "../../../../../lib/meeting-google";
import { getMeetingSettings, saveMeetingSettings } from "../../../../../lib/meeting-store";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { jsonError, jsonOk } from "../../../_utils/json";

export const runtime = "nodejs";

/** Disconnects the calendar. Booking closes with it: a new booking could no longer get its link. */
export async function DELETE(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("team");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  await removeGoogleConnection();
  const settings = await getMeetingSettings();
  if (settings.enabled) await saveMeetingSettings({ ...settings, enabled: false });
  await recordAdminAction(admin, "disconnect-meeting-google", { type: "meetings", id: "google" });
  return jsonOk({ google: await getGoogleStatus(), settings: await getMeetingSettings() });
}
