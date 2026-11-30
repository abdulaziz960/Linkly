import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../lib/admin-audit";
import { cleanCustomPageInput, createCustomPage, listAdminPages, type CustomPageInput } from "../../../../lib/custom-page-store";
import { jsonError, jsonOk } from "../../_utils/json";
import { isTrustedOrigin } from "../../../../lib/origin-guard";

export const runtime = "nodejs";

export async function GET() {
  const admin = await requirePlatformAdmin("content");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  return jsonOk(await listAdminPages());
}

export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("content");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const cleaned = cleanCustomPageInput(((await request.json().catch(() => null)) as CustomPageInput) ?? {});
  if (!cleaned.ok) return jsonError(cleaned.error, 400);
  const result = await createCustomPage(cleaned.data);
  if (!result.ok) return jsonError(result.error, result.status);
  await recordAdminAction(admin, "create-custom-page", { type: "page", id: result.page.id }, JSON.stringify({ slug: result.page.slug, published: result.page.published }));
  return jsonOk(result.page);
}
