import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import { createTenantWithSubscription, getSubscriptions } from "../../../../lib/subscriptions";
import { recordAdminAction } from "../../../../lib/admin-audit";
import { setClientGroup } from "../../../../lib/admin-client-groups";
import { isClientGroup } from "../../../../lib/client-groups";
import { businessTypeForActivity, isBusinessActivity } from "../../../../lib/business-activity";
import { jsonError, jsonOk } from "../../_utils/json";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { isValidRenewalAt } from "../../../../lib/subscription-access";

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
  const renewalAt = body.renewal || new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const amount = Number(body.amount ?? (status === "تجربة" ? 0 : 499));
  if (!isValidRenewalAt(renewalAt)) return jsonError("تاريخ التجديد غير صالح. أدخل تاريخاً صحيحاً.", 400);
  const billingCycle = body.billingCycle || (status === "تجربة" ? "تجربة 3 أيام" : "شهري");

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
