import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../../../lib/admin-audit";
import { getExtraUsers, setExtraUsers } from "../../../../../../lib/extra-users";
import { isExtraPrice, MAX_EXTRA_PRICE_SAR, MAX_EXTRA_USERS } from "../../../../../../lib/extras-pricing";
import { nextInvoice } from "../../../../../../lib/next-invoice";
import { isTrustedOrigin } from "../../../../../../lib/origin-guard";
import { prisma } from "../../../../../../lib/prisma";
import { isSallaBilled } from "../../../../../../lib/salla-billing";
import { isShopifyBilled } from "../../../../../../lib/shopify-billing";
import { getSubscriptionForTenant, logAdminAction } from "../../../../../../lib/subscriptions";
import { isProjectChild } from "../../../../../../lib/workspaces/store";
import { jsonError, jsonOk } from "../../../../_utils/json";

export const runtime = "nodejs";

type Subscription = NonNullable<Awaited<ReturnType<typeof getSubscriptionForTenant>>>;

const countUsers = (tenantId: string) => prisma.employee.count({ where: { tenantId, status: { not: "مُزال" } } });
const billedByStore = async (tenantId: string) => await isSallaBilled(tenantId) || await isShopifyBilled(tenantId);

async function describe(subscription: Subscription) {
  const { tenantId } = subscription;
  const [extra, next] = [await getExtraUsers(tenantId), await nextInvoice(subscription)];
  return {
    extraUsers: extra.count,
    unitPrice: extra.unitPrice,
    planLimit: subscription.employeeLimit,
    usersNow: await countUsers(tenantId),
    billingCycle: next?.billingCycle ?? "شهري",
    /** The next payment before tax and without the extra users. */
    otherCharges: next ? next.total - next.extraUsers : null,
    /** The whole next payment before tax, when it holds anything beyond the plan. */
    totalWithExtras: next && next.total > next.planPrice ? next.total : null,
    renewalAt: subscription.status === "نشط" ? subscription.renewalAt.slice(0, 10) : "",
    billedByStore: await billedByStore(tenantId)
  };
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const subscription = await getSubscriptionForTenant((await params).id);
  if (!subscription) return jsonError("العميل غير موجود", 404);
  return jsonOk(await describe(subscription));
}

/** `{ extraUsers: number, unitPrice: number }`: users this client may add beyond the plan, and the monthly price of each from the next payment on. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const { id: tenantId } = await params;
  const body = (await request.json().catch(() => null)) as { extraUsers?: unknown; unitPrice?: unknown } | null;
  const extraUsers = body?.extraUsers;
  const unitPrice = body?.unitPrice;
  if (typeof extraUsers !== "number" || !Number.isInteger(extraUsers) || extraUsers < 0 || extraUsers > MAX_EXTRA_USERS) return jsonError(`عدد المستخدمين الإضافيين بين 0 و${MAX_EXTRA_USERS}`, 400);
  if (!isExtraPrice(unitPrice)) return jsonError(`سعر المستخدم بين 0 و${MAX_EXTRA_PRICE_SAR} ريال، بدون كسور`, 400);

  const subscription = await getSubscriptionForTenant(tenantId);
  if (!subscription) return jsonError("العميل غير موجود", 404);
  if (await isProjectChild(tenantId)) return jsonError("المستخدمون الإضافيون يُضافون من حساب الشركة الأساسي", 409);
  if (extraUsers > 0 && unitPrice > 0 && await billedByStore(tenantId)) return jsonError("فاتورة هذا العميل تصدر من منصة المتجر (سلة أو شوبيفاي)، فلا يمكن إضافة سعر إليها من هنا. اجعل السعر 0 لإضافتهم مجانًا.", 409);

  const before = await getExtraUsers(tenantId);
  // Lowering the count under the users already there would leave them working for free.
  const usersNow = await countUsers(tenantId);
  const limit = subscription.employeeLimit + extraUsers;
  if (extraUsers < before.count && usersNow > limit) return jsonError(`لدى العميل ${usersNow} مستخدمين، والحد بعد التقليل ${limit}. احذف المستخدمين الزائدين أولًا.`, 409);

  if (extraUsers !== before.count || unitPrice !== before.unitPrice) {
    await setExtraUsers(tenantId, { count: extraUsers, unitPrice }, admin.name);
    await logAdminAction(tenantId, subscription.companyName, `المستخدمون الإضافيون من ${before.count} إلى ${extraUsers}، سعر الواحد ${unitPrice} ر.س شهريًا قبل الضريبة (من الفاتورة القادمة)، بواسطة ${admin.name}`);
    await recordAdminAction(admin, "update-extra-users", { type: "tenant", id: tenantId }, JSON.stringify({ from: before, to: { count: extraUsers, unitPrice } }));
  }
  return jsonOk(await describe(subscription));
}
