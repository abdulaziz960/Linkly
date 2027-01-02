import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../../lib/admin-auth";
import { getSubscriptionForTenant, logAdminAction } from "../../../../../../lib/subscriptions";
import { recordAdminAction } from "../../../../../../lib/admin-audit";
import { jsonError, jsonOk } from "../../../../_utils/json";
import { isTrustedOrigin } from "../../../../../../lib/origin-guard";
import { isExtraPrice, MAX_EXTRA_PRICE_SAR } from "../../../../../../lib/extras-pricing";
import { refreshOpenCheckouts } from "../../../../../../lib/storage-addon";
import { extraProjectsMonthlyCharge, projectQuota } from "../../../../../../lib/workspaces/feature";
import { getWorkspaceAddon, setWorkspaceAddon } from "../../../../../../lib/workspaces/addon-store";
import { getGroupContext } from "../../../../../../lib/workspaces/store";

export const runtime = "nodejs";

async function describe(tenantId: string, plan: string) {
  const addon = await getWorkspaceAddon(tenantId);
  const quota = projectQuota(plan, addon.extraProjects);
  const group = await getGroupContext(tenantId);
  return {
    plan,
    enabled: addon.enabled,
    extraProjects: addon.extraProjects,
    includedByPlan: quota.included,
    maxProjects: quota.maxProjects,
    projectsUsed: group ? group.projects.filter((project) => !project.archived).length : 1,
    unitPrice: addon.unitPrice,
    monthlyAddition: extraProjectsMonthlyCharge(addon.extraProjects, addon.unitPrice)
  };
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const { id: tenantId } = await params;
  const subscription = await getSubscriptionForTenant(tenantId);
  if (!subscription) return jsonError("العميل غير موجود", 404);
  return jsonOk(await describe(tenantId, subscription.plan));
}

/** `{ enabled: boolean, extraProjects: number, unitPrice?: number }`: whether this account may use projects, how many extra ones it bought, and the monthly price of each (left out, it stays as it is). */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("clients");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const { id: tenantId } = await params;
  const body = (await request.json().catch(() => null)) as { enabled?: unknown; extraProjects?: unknown; unitPrice?: unknown } | null;
  if (!body || typeof body.enabled !== "boolean") return jsonError("بيانات غير صالحة", 400);
  const extra = Number(body.extraProjects ?? 0);
  if (!Number.isInteger(extra) || extra < 0 || extra > 50) return jsonError("عدد مساحات العمل الإضافية بين 0 و50", 400);
  const unitPrice = body.unitPrice;
  if (unitPrice !== undefined && !isExtraPrice(unitPrice)) return jsonError(`سعر مساحة العمل بين 0 و${MAX_EXTRA_PRICE_SAR} ريال، بدون كسور`, 400);

  const subscription = await getSubscriptionForTenant(tenantId);
  if (!subscription) return jsonError("العميل غير موجود", 404);

  const saved = await setWorkspaceAddon(tenantId, { enabled: body.enabled, extraProjects: extra, unitPrice }, admin.name);
  await refreshOpenCheckouts(tenantId, "تغير عدد مساحات العمل الإضافية أو سعرها");
  await logAdminAction(tenantId, subscription.companyName, `مساحات العمل: ${body.enabled ? "مفعّلة" : "غير مفعّلة"}، مساحات عمل إضافية مشتراة: ${extra}، سعر الواحدة ${saved.unitPrice} ر.س شهريًا قبل الضريبة، بواسطة ${admin.name}`);
  await recordAdminAction(admin, "update-workspaces-addon", { type: "tenant", id: tenantId }, JSON.stringify({ enabled: body.enabled, extraProjects: extra, unitPrice: saved.unitPrice }));
  return jsonOk(await describe(tenantId, subscription.plan));
}
