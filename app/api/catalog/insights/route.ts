import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { userHasViewPermission } from "../../../../lib/permissions-server";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { catalogExtraBlockedMessage } from "../../../../lib/plan-access-server";
import { ensureSchema } from "../../../../lib/database";
import { customerInsights, getCareSettings, listBirthdays, ratingSummary, saveCareSettings, setBirthday, winbackReport } from "../../../../lib/customer-care";
import { workspaceWhatsappDigits } from "../../../../lib/wa-links";
import { getTenantCompanyName, logAdminAction } from "../../../../lib/subscriptions";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

async function authorize(request: NextRequest | null) {
  if (request && !isTrustedOrigin(request)) return { error: jsonError("الطلب مرفوض (مصدر غير موثوق)", 403) };
  const user = await getCurrentUser();
  if (!user) return { error: jsonError("غير مصرح", 401) };
  if (!(await userHasViewPermission(user, "catalog"))) return { error: jsonError("لا تملك صلاحية الوصول لهذه الميزة", 403) };
  const locked = await catalogExtraBlockedMessage(user.tenantId, "loyalty");
  if (locked) return { error: jsonError(locked, 403) };
  return { user };
}

/** Who the customers are, what the messages brought back, the ratings and the settings. */
export async function GET() {
  const auth = await authorize(null);
  if (auth.error) return auth.error;
  await ensureSchema();
  const tenantId = auth.user.tenantId;
  const settings = await getCareSettings(tenantId);
  const [{ orders, customers, monthly }, birthdays, ratings, whatsapp] = await Promise.all([
    customerInsights(tenantId, settings),
    listBirthdays(tenantId),
    ratingSummary(tenantId),
    workspaceWhatsappDigits(tenantId)
  ]);
  const counts = { new: 0, active: 0, regular: 0, declining: 0, stopped: 0 };
  for (const customer of customers) counts[customer.segment] += 1;
  return jsonOk({ settings, counts, monthly, ratings, whatsapp, winback: await winbackReport(tenantId, orders), customers: customers.slice(0, 200).map((customer) => ({ ...customer, birthday: birthdays.get(customer.phone) ?? null })) });
}

export async function PUT(request: NextRequest) {
  const auth = await authorize(request);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as unknown;
  if (!body || typeof body !== "object") return jsonError("طلب غير صالح", 400);
  const settings = await saveCareSettings(auth.user.tenantId, body);
  await logAdminAction(auth.user.tenantId, await getTenantCompanyName(auth.user.tenantId), `تم تحديث رسائل العملاء التلقائية بواسطة ${auth.user.name}.`, "معلومة", "الكتالوج");
  return jsonOk(settings);
}

/** A customer's birthday (month 0 removes it). */
export async function POST(request: NextRequest) {
  const auth = await authorize(request);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as { phone?: string; month?: number; day?: number } | null;
  if (!(await setBirthday(auth.user.tenantId, String(body?.phone ?? ""), Number(body?.month) || 0, Number(body?.day) || 0))) return jsonError("تاريخ أو رقم غير صالح", 400);
  return jsonOk({ saved: true });
}
