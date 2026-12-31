import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../../../lib/admin-audit";
import { isSellableBillingCycle, priceForCycle } from "../../../../../../lib/billing-pricing";
import { ensureSchema } from "../../../../../../lib/database";
import { isTrustedOrigin } from "../../../../../../lib/origin-guard";
import { PAYMENT_STATUS } from "../../../../../../lib/payment-status";
import { prisma } from "../../../../../../lib/prisma";
import { isSallaBilled } from "../../../../../../lib/salla-billing";
import { isShopifyBilled } from "../../../../../../lib/shopify-billing";
import { AWAITING_PAYMENT_STATUS } from "../../../../../../lib/subscription-access";
import { invalidateTenantSubscriptionRow } from "../../../../../../lib/tenant-subscription-row";
import { isProjectChild } from "../../../../../../lib/workspaces/store";
import { jsonError, jsonOk } from "../../../../_utils/json";

export const runtime = "nodejs";

/** Ends a client's free trial now: the dashboard closes and opens again with the first payment. Nothing of theirs is deleted. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const { id: tenantId } = await params;
  const body = await request.json().catch(() => null) as { billingCycle?: unknown; monthlyPrice?: unknown } | null;
  const billingCycle = body?.billingCycle;
  const monthlyPrice = body?.monthlyPrice;
  if (!isSellableBillingCycle(billingCycle)) return jsonError("اختر دورة فوترة شهرية أو سنوية.", 400);
  if (typeof monthlyPrice !== "number" || !Number.isFinite(monthlyPrice) || monthlyPrice < 1 || monthlyPrice > 5_000_000) {
    return jsonError("أدخل سعر الباقة الشهري ليدفعه العميل.", 400);
  }

  await ensureSchema();
  const trial = await prisma.subscription.findUnique({
    where: { tenantId },
    select: { status: true, plan: true, billingCycle: true, amount: true, renewalAt: true, companyName: true }
  });
  if (!trial) return jsonError("الاشتراك غير موجود", 404);
  if (trial.status !== "تجربة") return jsonError("التحويل متاح للحسابات التجريبية فقط.", 409);
  if (await isSallaBilled(tenantId) || await isShopifyBilled(tenantId)) return jsonError("تُدار تجربة هذا الحساب من منصة المتجر.", 409);
  if (await isProjectChild(tenantId)) return jsonError("هذا مشروع داخل حساب آخر، والدفع من الحساب الأساسي.", 409);
  if (await prisma.subscriptionPayment.count({ where: { tenantId, status: PAYMENT_STATUS.completed } })) {
    return jsonError("هذا العميل سبق أن دفع اشتراكًا.", 409);
  }
  const planRow = await prisma.plan.findFirst({ where: { name: trial.plan }, select: { monthlyPrice: true } });
  if (!planRow) return jsonError("باقة العميل غير موجودة. غيّر باقته أولًا.", 409);

  // As when a client is added awaiting payment: a price that is not the plan's own is kept as the price agreed with this client.
  const amount = priceForCycle(monthlyPrice, billingCycle);
  const agreed = monthlyPrice !== planRow.monthlyPrice;
  const result = await prisma.subscription.updateMany({
    where: { tenantId, status: "تجربة", plan: trial.plan },
    data: {
      status: AWAITING_PAYMENT_STATUS,
      billingCycle,
      amount,
      renewalAt: new Date().toISOString().slice(0, 10),
      customPrice: agreed ? amount : 0,
      customPriceCycle: agreed ? billingCycle : "",
      customPricePlan: agreed ? trial.plan : "",
      updatedAt: new Date().toISOString()
    }
  });
  if (!result.count) return jsonError("تغيّر الاشتراك أثناء التحويل. حدّث الصفحة وحاول مرة أخرى.", 409);

  invalidateTenantSubscriptionRow(tenantId);
  await recordAdminAction(admin, "trial-to-awaiting-payment", { type: "tenant", id: tenantId }, JSON.stringify({
    subject: trial.companyName,
    before: { status: trial.status, billingCycle: trial.billingCycle, amount: trial.amount, renewalAt: trial.renewalAt },
    after: { status: AWAITING_PAYMENT_STATUS, billingCycle, amount }
  }));
  return jsonOk({ status: AWAITING_PAYMENT_STATUS, billingCycle, amount });
}
