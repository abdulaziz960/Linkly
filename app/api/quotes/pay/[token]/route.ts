import { NextRequest, NextResponse } from "next/server";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { consumeRateLimit, requestIdentifier } from "../../../../../lib/rate-limit";
import { prisma } from "../../../../../lib/prisma";
import { fetchMoyasarPayment, paymentMatchesRow, summarizeMoyasarPayment } from "../../../../../lib/moyasar";
import { PAYMENT_STATUS } from "../../../../../lib/payment-status";
import { applyVerifiedGatewayOutcome, expectedHalalas, getTenantCompanyName, invoiceAmountMatches, logAdminAction } from "../../../../../lib/subscriptions";
import { getQuoteByToken } from "../../../../../lib/quotes/store";
import { jsonError } from "../../../_utils/json";

export const runtime = "nodejs";

/**
 * Confirms a card payment made on a quote's payment page. The payer has no account to sign in with: the quote's link says which payment
 * is being paid (never the request), and the browser only reports the gateway's payment id. Its status and amount are read from the
 * gateway with our secret key, and it must carry this payment's id, the same rules as the signed-in checkout.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const limit = await consumeRateLimit("quote-pay", requestIdentifier(request, "public"), 20, 10 * 60_000);
  if (!limit.allowed) return jsonError("محاولات كثيرة. حاول مرة أخرى بعد قليل", 429);
  const body = (await request.json().catch(() => null)) as { moyasarPaymentId?: unknown } | null;
  const moyasarPaymentId = typeof body?.moyasarPaymentId === "string" ? body.moyasarPaymentId.trim().slice(0, 100) : "";
  if (!moyasarPaymentId) return jsonError("بيانات غير صالحة", 400);

  const quote = await getQuoteByToken((await params).token);
  if (!quote || quote.status !== "approved" || !quote.paymentId) return jsonError("الرابط غير صالح", 404);
  const kind = quote.linkedExisting ? "campaign_topup" : "subscription";
  const where = { id: quote.paymentId };
  const payment = quote.linkedExisting ? await prisma.campaignPayment.findUnique({ where }) : await prisma.subscriptionPayment.findUnique({ where });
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
    await logAdminAction(payment.tenantId, company, `تعارض مبلغ في سداد عرض السعر ${quote.number}: دفعة Moyasar ${moyasarPaymentId} بقيمة ${charge.amount} هللة بينما المسجل ${expectedHalalas(payment)} هللة. لم يتم تفعيل أي مزايا - تحقق يدويًا.`, "خطأ");
    return jsonError("تعارض في المبلغ، تواصلوا معنا", 409);
  }

  // Kept on the row so the reconciler can ask the gateway about it if this answer is not final yet.
  const data = { moyasarId: moyasarPaymentId };
  if (quote.linkedExisting) await prisma.campaignPayment.update({ where, data });
  else await prisma.subscriptionPayment.update({ where, data });

  const { outcome } = await applyVerifiedGatewayOutcome(kind, payment.id, charge.status, summarizeMoyasarPayment(charge));
  if (outcome === "completed") await logAdminAction(payment.tenantId, company, `تم سداد عرض السعر ${quote.number} بالبطاقة عبر Moyasar بقيمة ${payment.amount} ر.س شامل الضريبة.`);
  return NextResponse.json({ ok: true, outcome });
}
