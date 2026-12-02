import { NextRequest } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { isMoyasarConfigured } from "../../../../lib/moyasar";
import { consumeRateLimit, requestIdentifier } from "../../../../lib/rate-limit";
import { cancelStorage, createStoragePayment, resumeStorage } from "../../../../lib/storage-addon";
import { accountStorage, accountStorageSale } from "../../../../lib/storage-account";
import { getTenantCompanyName, logAdminAction } from "../../../../lib/subscriptions";
import { totalBytes } from "../../../../lib/storage";
import { billingTenantFor } from "../../../../lib/workspaces/store";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

/** The short figure shown beside the Storage icon. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (user.role !== "مالك الحساب") return jsonError("لا تملك صلاحية الوصول", 403);
  const storage = await accountStorage(await billingTenantFor(user.tenantId));
  return jsonOk({ used: totalBytes(storage.breakdown), capacityGb: storage.capacityGb });
}

/** Starts adding monthly storage: the card pays the share of the days left, on /billing/pay/storage. */
export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const user = await getCurrentUser({ allowExpired: true });
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (user.role !== "مالك الحساب" || user.workspaceRestricted) return jsonError("الشراء متاح لمالك الحساب فقط", 403);
  const limit = await consumeRateLimit("storage-buy", requestIdentifier(request, user.id), 10, 10 * 60_000);
  if (!limit.allowed) return jsonError("محاولات كثيرة. حاول مرة أخرى بعد قليل", 429);
  if (!isMoyasarConfigured()) return jsonError("بوابة الدفع غير مهيأة حاليًا. تواصل مع الدعم الفني.", 503);
  const account = await billingTenantFor(user.tenantId);
  if (!(await accountStorageSale(account))) return jsonError("شراء المساحة متاح لاشتراك مدفوع وسارٍ", 409);
  const body = (await request.json().catch(() => null)) as { gb?: unknown } | null;
  const result = await createStoragePayment(account, await getTenantCompanyName(account), body?.gb);
  return result.ok ? jsonOk({ paymentId: result.paymentId }) : jsonError(result.error, 400);
}

/** `{ action: "cancel" | "resume" }`: stop renewing the extra storage, or take that back. */
export async function PATCH(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const user = await getCurrentUser({ allowExpired: true });
  if (!user) return jsonError("يلزم تسجيل الدخول", 401);
  if (user.role !== "مالك الحساب" || user.workspaceRestricted) return jsonError("متاح لمالك الحساب فقط", 403);
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== "cancel" && body?.action !== "resume") return jsonError("بيانات غير صالحة", 400);
  const account = await billingTenantFor(user.tenantId);
  const addon = body.action === "cancel" ? await cancelStorage(account) : await resumeStorage(account);
  if (!addon) return jsonError(body.action === "cancel" ? "لا توجد مساحة إضافية لإلغائها" : "انتهت مهلة التراجع، أضيفوا المساحة من جديد", 409);
  await logAdminAction(account, await getTenantCompanyName(account), body.action === "cancel" ? "ألغى العميل المساحة الإضافية من التجديد القادم." : "تراجع العميل عن إلغاء المساحة الإضافية.");
  return jsonOk({ addon });
}
