import { chargeHalalas } from "../../../../lib/charge-amount";
import { extraProjectsCharge } from "../../../../lib/workspaces/addons";
import { extraStorageCharge } from "../../../../lib/storage-addon";
import { isProjectChild } from "../../../../lib/workspaces/store";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { getCurrentUser } from "../../../../lib/auth";
import { ensureSchema } from "../../../../lib/database";
import { prisma } from "../../../../lib/prisma";
import { buildPaymentMetadata, isMoyasarConfigured } from "../../../../lib/moyasar";
import { PAYMENT_GATEWAY, PAYMENT_STATUS } from "../../../../lib/payment-status";
import { computeProrationCredit } from "../../../../lib/subscriptions";
import { planFeatures } from "../../../../lib/plan-features";
import { isBillingCycle, isSellableBillingCycle, isSamePlanRenewalTooEarly, cyclePriceFor, RENEWAL_WINDOW_DAYS, type BillingCycle } from "../../../../lib/billing-pricing";
import { reservePromoCodeUsage, releasePromoCodeUsage, promoCodeErrorMessage, type PromoCodeErrorCode } from "../../../../lib/promo-codes";
import { isSallaBilled } from "../../../../lib/salla-billing";
import { isShopifyBilled, startShopifyCheckout } from "../../../../lib/shopify-billing";
import { getAppOrigin } from "../../../../lib/app-url";
import { activityStartMessage, isPlanOpenForActivity } from "../../../../lib/business-activity";
import { getTenantActivity } from "../../../../lib/tenant-activity";
import { openWorkspaceQuote } from "../../../../lib/quotes/store";
import { quotePayPath } from "../../../../lib/quotes/model";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const user = await getCurrentUser({ allowExpired: true });
  if (!user) return NextResponse.json({ error: "سجّل الدخول أولًا" }, { status: 401 });
  // A project of a multi-project account has no subscription of its own: plan and payment are managed on the original account.
  if (await isProjectChild(user.tenantId)) return NextResponse.json({ error: "الاشتراك والدفع على مستوى حساب الشركة. افتح مساحة العمل الأساسية لإدارتهما." }, { status: 409 });
  if (user.role !== "مالك الحساب") return NextResponse.json({ error: "إدارة الاشتراك متاحة لمالك الحساب" }, { status: 403 });
  const { planId, billingCycle: requestedBillingCycle, promoCode } = await request.json().catch(() => ({ planId: "" })) as { planId?: string; billingCycle?: unknown; promoCode?: string };
  if (requestedBillingCycle !== undefined && !isSellableBillingCycle(requestedBillingCycle)) return NextResponse.json({ error: "دورة الدفع غير متاحة. اختر شهري أو سنوي." }, { status: 400 });
  const billingCycle: BillingCycle = isSellableBillingCycle(requestedBillingCycle) ? requestedBillingCycle : "شهري";
  await ensureSchema();
  const subscription = await prisma.subscription.findUnique({ where: { tenantId: user.tenantId } });
  // A workspace opened by an approved quote opens by paying that quote: no other package or price until it is paid.
  const openQuote = subscription?.status === "متوقف" ? await openWorkspaceQuote(user.tenantId) : null;
  if (openQuote) return NextResponse.json({ paymentUrl: quotePayPath(openQuote.token) });
  const plan = await prisma.plan.findFirst({
    where: subscription ? { id: planId, OR: [{ active: 1 }, { name: subscription.plan }] } : { id: planId, active: 1 }
  });
  if (!plan) return NextResponse.json({ error: "الباقة غير موجودة" }, { status: 404 });
  // Quote-based plan ("صمم باقتك"): only its existing subscribers can renew it here.
  if (planFeatures[plan.name]?.custom && subscription?.plan !== plan.name) return NextResponse.json({ error: "هذه الباقة بعرض سعر خاص، تواصل معنا لتصميم باقتك" }, { status: 400 });
  // A package below where this kind of business starts is not sold to it (the one already subscribed to stays renewable).
  const activity = await getTenantActivity(user.tenantId);
  if (activity && subscription?.plan !== plan.name && !isPlanOpenForActivity(plan.name, activity)) return NextResponse.json({ error: activityStartMessage(activity) }, { status: 400 });
  if (plan.monthlyPrice < 1) return NextResponse.json({ error: "سعر الباقة غير صالح" }, { status: 400 });
  // Same plan, same cycle, still paid up for more than the renewal window:
  // a second payment would only stack on the first. Renewal opens shortly
  // before the period ends (or once it lapses); a different plan or cycle
  // is unaffected.
  if (isSamePlanRenewalTooEarly(subscription, plan.name, billingCycle)) {
    return NextResponse.json(
      { error: `باقتك الحالية (${plan.name}) سارية حتى ${subscription?.renewalAt}. يمكنك تجديدها قبل انتهائها بـ ${RENEWAL_WINDOW_DAYS} أيام، أو اختر باقة أعلى للترقية.` },
      { status: 409 }
    );
  }
  const companyName = subscription?.companyName || user.name;
  // Multi-project accounts: every extra project bought (admin panel) is added to the subscription, with the same cycle discount.
  // Rented extra storage is added too, at its monthly price times the months of the cycle.
  // The price agreed with this client replaces the plan's list price for the plan and cycle it was agreed for.
  const listPrice = cyclePriceFor(subscription, plan, billingCycle) + await extraProjectsCharge(user.tenantId, billingCycle) + await extraStorageCharge(user.tenantId, billingCycle, plan.name);

  if (subscription && subscription.plan !== plan.name) {
    const employeeCount = await prisma.employee.count({ where: { tenantId: user.tenantId, status: { not: "مُزال" } } });
    if (employeeCount > plan.employeeLimit) {
      return NextResponse.json(
        { error: `عدد الموظفين الحالي (${employeeCount}) أكبر من الحد المسموح في هذه الباقة (${plan.employeeLimit}). ألغِ بعض الموظفين قبل التبديل إليها.` },
        { status: 400 }
      );
    }
  }
  if (await isSallaBilled(user.tenantId)) return NextResponse.json({ error: "اشتراكك يُدار ويُدفع من سلة. لتغيير الباقة أو التجديد أو الإلغاء افتح لوحة متجرك في سلة ← التطبيقات ← Linkly." }, { status: 400 });
  // A workspace created by installing Linkly from Shopify pays through Shopify Billing (lib/shopify-billing.ts),
  // never through Moyasar; the owner is sent to Shopify's approval page.
  if (await isShopifyBilled(user.tenantId)) {
    if (promoCode) return NextResponse.json({ error: "أكواد الخصم غير متاحة للدفع عبر شوبيفاي" }, { status: 400 });
    const shopify = await startShopifyCheckout({ tenantId: user.tenantId, userId: user.id, plan, billingCycle, returnOrigin: getAppOrigin(request) });
    if ("error" in shopify) return NextResponse.json({ error: shopify.error }, { status: shopify.status });
    return NextResponse.json({ paymentUrl: shopify.confirmationUrl, gateway: "shopify" });
  }
  const proration = computeProrationCredit({
    now: new Date(),
    currentStatus: subscription?.status,
    currentPlan: subscription?.plan,
    currentAmount: subscription?.amount,
    currentRenewalAt: subscription?.renewalAt,
    currentBillingCycle: isBillingCycle(subscription?.billingCycle) ? subscription?.billingCycle : "شهري",
    newPlanName: plan.name,
    newPlanPrice: listPrice
  });
  const chargeAmount = proration.creditAmount > 0 ? proration.finalAmount : listPrice;

  const pendingStaleAfterMs = 60 * 60 * 1000;
  const staleCutoff = new Date(Date.now() - pendingStaleAfterMs).toISOString();
  const staleRows = await prisma.subscriptionPayment.findMany({
    where: { tenantId: user.tenantId, status: PAYMENT_STATUS.pending, createdAt: { lt: staleCutoff }, initiatedBy: { not: "quote" } },
    select: { id: true }
  });
  if (staleRows.length) {
    await prisma.subscriptionPayment.updateMany({
      where: { id: { in: staleRows.map((row) => row.id) } },
      data: { status: PAYMENT_STATUS.expired, failedAt: new Date().toISOString(), failureReason: "لم يُستكمل الدفع خلال المهلة" }
    });
    for (const row of staleRows) await releasePromoCodeUsage(row.id, "expired");
  }

  const activePending = await prisma.subscriptionPayment.findFirst({
    where: { tenantId: user.tenantId, status: PAYMENT_STATUS.pending, planName: plan.name, billingCycle, initiatedBy: { not: "quote" } },
    orderBy: { createdAt: "desc" }
  });
  if (activePending && !promoCode) {
    return NextResponse.json({ paymentId: activePending.id });
  }
  if (activePending && promoCode) {
    await prisma.subscriptionPayment.update({
      where: { id: activePending.id },
      data: { status: PAYMENT_STATUS.expired, failedAt: new Date().toISOString(), failureReason: "استُبدلت بمحاولة جديدة بكود خصم" }
    });
    await releasePromoCodeUsage(activePending.id, "expired");
  }

  const paymentId = `sub-pay-${randomUUID()}`;
  let finalChargeAmount = chargeAmount;
  let discountAmountSar = 0;
  let normalizedPromoCode = "";

  if (promoCode) {
    let reservationError: PromoCodeErrorCode | null = null;
    await prisma.$transaction(async (tx) => {
      const reservation = await reservePromoCodeUsage(tx, {
        code: promoCode,
        tenantId: user.tenantId,
        planId: plan.id,
        planName: plan.name,
        amountSar: chargeAmount,
        paymentId,
        userId: user.id,
        userName: user.name,
        email: user.email
      });
      if (!reservation.ok) {
        reservationError = reservation.errorCode;
        return;
      }
      finalChargeAmount = reservation.finalAmount;
      discountAmountSar = reservation.discountAmount;
      normalizedPromoCode = promoCode.trim().toUpperCase();
    });
    if (reservationError) {
      return NextResponse.json({ error: promoCodeErrorMessage(reservationError, "ar") }, { status: 400 });
    }
  }

  // The price is without tax: 15% is added to the total charged to the card (new customers only) (`amount` keeps the price without tax).
  const amountHalalas = await chargeHalalas(user.tenantId, finalChargeAmount);
  const stagedRow = {
    id: paymentId,
    tenantId: user.tenantId,
    amount: finalChargeAmount,
    amountHalalas,
    status: PAYMENT_STATUS.pending,
    createdAt: new Date().toISOString(),
    planName: plan.name,
    planEmployeeLimit: plan.employeeLimit,
    planMessageQuota: plan.messageQuota,
    listPrice,
    billingCycle,
    prorationCreditAmount: proration.creditAmount,
    promoCode: normalizedPromoCode,
    discountAmount: discountAmountSar,
    initiatedBy: "owner"
  };

  if (isMoyasarConfigured()) {
    const metadata = buildPaymentMetadata({
      kind: "subscription",
      tenantId: user.tenantId,
      paymentId,
      initiatedBy: "owner",
      companyName,
      planId: plan.id,
      planName: plan.name,
      gateway: PAYMENT_GATEWAY.moyasar
    });
    await prisma.subscriptionPayment.create({
      data: {
        ...stagedRow,
        gateway: PAYMENT_GATEWAY.moyasar,
        gatewayStatus: "initiated",
        metadataJson: JSON.stringify(metadata)
      }
    });
    return NextResponse.json({ paymentId });
  }
  await releasePromoCodeUsage(paymentId, "failed");
  return NextResponse.json({ error: "بوابة الدفع غير مهيأة حاليًا" }, { status: 503 });
}
