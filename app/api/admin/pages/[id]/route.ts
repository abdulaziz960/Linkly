import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../../lib/admin-audit";
import { cleanCustomPageInput, deleteCustomPage, updateCustomPage, type CustomPageInput } from "../../../../../lib/custom-page-store";
import { jsonError, jsonOk } from "../../../_utils/json";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("content");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const { id } = await params;
  const cleaned = cleanCustomPageInput(((await request.json().catch(() => null)) as CustomPageInput) ?? {});
  if (!cleaned.ok) return jsonError(cleaned.error, 400);
  const result = await updateCustomPage(id, cleaned.data);
  if (!result.ok) return jsonError(result.error, result.status);
  await recordAdminAction(admin, "update-custom-page", { type: "page", id }, JSON.stringify({ slug: result.page.slug, published: result.page.published }));
  return jsonOk(result.page);
}

export async function DELETE(request: NextRequest, { params }: Context) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("content");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const { id } = await params;
  if (!(await deleteCustomPage(id))) return jsonError("الصفحة غير موجودة", 404);
  await recordAdminAction(admin, "delete-custom-page", { type: "page", id }, "");
  return jsonOk({ deleted: true });
}
