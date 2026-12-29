import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../../lib/admin-audit";
import { cleanCustomerLogo, deleteCustomerLogo, updateCustomerLogo } from "../../../../../lib/customer-logos";
import { jsonError, jsonOk } from "../../../_utils/json";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";

export const runtime = "nodejs";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);

  const admin = await requirePlatformAdmin("content");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const cleaned = cleanCustomerLogo(body ?? {});
  if (!cleaned.ok) return jsonError(cleaned.error, 400);

  const item = await updateCustomerLogo(id, cleaned.data);
  if (!item) return jsonError("الشعار غير موجود", 404);
  await recordAdminAction(admin, "update-customer-logo", { type: "customer-logo", id }, JSON.stringify({ name: item.name, active: item.active }));
  return jsonOk(item);
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);

  const admin = await requirePlatformAdmin("content");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const { id } = await params;
  if (!(await deleteCustomerLogo(id))) return jsonError("الشعار غير موجود", 404);
  await recordAdminAction(admin, "delete-customer-logo", { type: "customer-logo", id }, "");
  return jsonOk({ deleted: true });
}
