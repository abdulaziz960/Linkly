import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { fetchMoyasarPayment, paymentMatchesRow, summarizeMoyasarPayment } from "../../../../../lib/moyasar";
import { PAYMENT_STATUS } from "../../../../../lib/payment-status";
import { prisma } from "../../../../../lib/prisma";
import { storageOrderOf } from "../../../../../lib/storage";
import { findStoragePayment } from "../../../../../lib/storage-addon";
import { applyVerifiedGatewayOutcome, expectedHalalas, getTenantCompanyName, invoiceAmountMatches, logAdminAction } from "../../../../../lib/subscriptions";
import { billingTenantFor } from "../../../../../lib/workspaces/store";
import { jsonError } from "../../../_utils/json";

export const runtime = "nodejs";

/** Confirms a storage purchase: the browser reports the gateway's payment id; its status and amount are read with our secret key. */
export async function POST(request: NextRequest) {
  const user = await getCurrentUser({ allowExpired: true });
  if (!user) return jsonError("سجّل الدخول أولًا", 401);
  if (user.role !== "مالك الحساب") return jsonError("الدفع متاح لمالك الحساب فقط", 403);
  const { paymentId, moyasarPaymentId } = await request.json().catch(() => ({})) as { paymentId?: string; moyasarPaymentId?: string };
  if (typeof paymentId !== "string" || typeof moyasarPaymentId !== "string" || !moyasarPaymentId) return jsonError("بيانات غير صالحة", 400);

  const payment = await findStoragePayment(await billingTenantFor(user.tenantId), paymentId);
  if (!payment) return jsonError("الدفعة غير موجودة", 404);
  if (payment.status === PAYMENT_STATUS.completed) return NextResponse.json({ ok: true, outcome: "completed" });
  if (payment.status !== PAYMENT_STATUS.pending) return jsonError("هذه الدفعة لم تعد قابلة للسداد", 409);

  // One charge pays one row, once.
  const used = { moyasarId: moyasarPaymentId, status: PAYMENT_STATUS.completed, id: { not: payment.id } };
  if (await prisma.subscriptionPayment.findFirst({ where: used }) || await prisma.campaignPayment.findFirst({ where: used })) return jsonError("هذه الدفعة مستخدمة مسبقًا", 409);

  const charge = await fetchMoyasarPayment(moyasarPaymentId);
  if (!charge) return jsonError("تعذر التحقق من الدفعة، حاول مرة أخرى", 502);
  if (!paymentMatchesRow(charge, payment.id)) return jsonError("هذه الدفعة لا تخص هذا الطلب", 409);
  const company = await getTenantCompanyName(payment.tenantId);
  if (!invoiceAmountMatches(charge.amount, payment)) {
    await logAdminAction(payment.tenantId, company, `تعارض مبلغ في شراء مساحة: دفعة Moyasar ${moyasarPaymentId} بقيمة ${charge.amount} هللة بينما المسجل ${expectedHalalas(payment)} هللة. لم تُضف أي مساحة - تحقق يدويًا.`, "خطأ");
    return jsonError("تعارض في المبلغ، تواصل مع الدعم", 409);
  }

  await prisma.campaignPayment.update({ where: { id: payment.id }, data: { moyasarId: moyasarPaymentId } });
  const { outcome, changed } = await applyVerifiedGatewayOutcome("campaign_topup", payment.id, charge.status, summarizeMoyasarPayment(charge));
  if (outcome === "completed" && changed) await logAdminAction(payment.tenantId, company, `أضاف العميل ${storageOrderOf(payment.metadataJson).gb} جيجا مساحة شهرية: دفع ${payment.amount} ر.س عن المدة الباقية، ثم ${storageOrderOf(payment.metadataJson).monthlyHalalas / 100} ر.س شهريًا مع التجديد.`);
  return NextResponse.json({ ok: true, outcome });
}
