import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import { createTenantWithSubscription, getSubscriptions } from "../../../../lib/subscriptions";
import { recordAdminAction } from "../../../../lib/admin-audit";
import { setClientGroup } from "../../../../lib/admin-client-groups";
import { isClientGroup } from "../../../../lib/client-groups";
import { businessTypeForActivity, isBusinessActivity } from "../../../../lib/business-activity";
import { jsonError, jsonOk } from "../../_utils/json";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { AWAITING_PAYMENT_STATUS, isValidRenewalAt } from "../../../../lib/subscription-access";
import { isSellableBillingCycle, priceForCycle } from "../../../../lib/billing-pricing";
import { prisma } from "../../../../lib/prisma";

export const runtime = "nodejs";

export async function GET() {
  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  return jsonOk(await getSubscriptions());
}

export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);

  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const body = (await request.json()) as {
    company?: string;
    owner?: string;
    ownerEmail?: string;
    plan?: string;
    status?: string;
    renewal?: string;
    amount?: number;
    billingCycle?: string;
    group?: unknown;
    activity?: unknown;
  };

  const company = body.company?.trim();
  const owner = body.owner?.trim();
  const ownerEmail = body.ownerEmail?.trim();

  if (!company) return jsonError("اسم العميل مطلوب");
  if (!owner) return jsonError("اسم المسؤول مطلوب");
  if (!ownerEmail) return jsonError("البريد الإلكتروني لصاحب الحساب مطلوب");

  const plan = body.plan || "باقة النمو";
  const status = body.status || "تجربة";
  const awaitingPayment = status === AWAITING_PAYMENT_STATUS;
  const renewalAt = (awaitingPayment ? new Date().toISOString().slice(0, 10) : body.renewal) || new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let amount = Number(body.amount ?? (status === "تجربة" ? 0 : 499));
  if (!isValidRenewalAt(renewalAt)) return jsonError("تاريخ التجديد غير صالح. أدخل تاريخاً صحيحاً.", 400);
  const billingCycle = body.billingCycle || (status === "تجربة" ? "تجربة 3 أيام" : "شهري");

  // The client pays first: the typed monthly price becomes what one cycle costs, kept as an agreed price when it is not the plan's own.
  let agreedPrice: number | undefined;
  if (awaitingPayment) {
    if (!isSellableBillingCycle(billingCycle)) return jsonError("اختر دورة فوترة شهرية أو سنوية لعميل بانتظار الدفع", 400);
    if (!Number.isFinite(amount) || amount < 1) return jsonError("أدخل قيمة الباقة ليدفعها العميل", 400);
    const planRow = await prisma.plan.findFirst({ where: { name: plan, active: 1 }, select: { monthlyPrice: true } });
    if (!planRow) return jsonError("الباقة غير متاحة", 400);
    const typedMonthly = amount;
    amount = Math.round(priceForCycle(typedMonthly, billingCycle));
    if (typedMonthly !== planRow.monthlyPrice) agreedPrice = amount;
  }

  // The kind of business shapes the client's dashboard and limits, exactly as when a visitor signs up.
  const activity = isBusinessActivity(body.activity) ? body.activity : null;

  try {
    const { subscription, inviteDelivery } = await createTenantWithSubscription({
      companyName: company,
      businessType: activity ? businessTypeForActivity(activity) : undefined,
      ownerName: owner,
      ownerEmail,
      plan,
      status,
      amount,
      billingCycle,
      renewalAt,
      agreedPrice,
      adminName: admin.name
    });

    if (subscription && isClientGroup(body.group)) {
      // The account already exists at this point: a failure here must not report the creation itself as failed.
      await setClientGroup([subscription.tenantId], body.group, admin.name).catch((error) => console.error("Could not classify the new client", error));
    }
    await recordAdminAction(admin, "create-client", { type: "tenant", id: subscription?.tenantId || "" }, JSON.stringify({ company, plan, status, amount }));
    return jsonOk({ subscription, inviteDelivery });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "تعذر إنشاء العميل", 409);
  }
}
