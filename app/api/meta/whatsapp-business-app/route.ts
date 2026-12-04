import { getCurrentUser } from "../../../../lib/auth";
import { getIntegrationSettings } from "../../../../lib/database";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { consumeRateLimit } from "../../../../lib/rate-limit";
import { getCoexistenceState, requestBusinessAppSync } from "../../../../lib/whatsapp-coexistence";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

/** For a number also used in the WhatsApp Business app: how far the copying of contacts and old chats has got. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (!(await userHasViewPermission(user, "settings"))) return jsonError("لا تملك صلاحية الوصول لإعدادات القنوات", 403);
  const settings = await getIntegrationSettings("whatsapp", user.tenantId);
  return jsonOk({ state: await getCoexistenceState(user.tenantId, settings.phoneNumberId) });
}

/** Asks Meta again for a sync it did not accept (only possible within 24 hours of connecting). */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (user.role !== "مالك الحساب") return jsonError("مزامنة تطبيق واتساب متاحة لمالك الحساب فقط", 403);
  const settings = await getIntegrationSettings("whatsapp", user.tenantId);
  const before = await getCoexistenceState(user.tenantId, settings.phoneNumberId);
  if (!before?.canRetrySync) return jsonError("لا يمكن طلب المزامنة الآن. لإعادتها افصل الرقم من التطبيق ثم اربطه من جديد.", 409);
  const limit = await consumeRateLimit("whatsapp-business-app-sync", user.tenantId, 5, 60 * 60 * 1000);
  if (!limit.allowed) return jsonError("بلغت حد المحاولات. حاول لاحقًا", 429);
  await requestBusinessAppSync(user.tenantId, settings.phoneNumberId, settings.accessToken);
  return jsonOk({ state: await getCoexistenceState(user.tenantId, settings.phoneNumberId) });
}
