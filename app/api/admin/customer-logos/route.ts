import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../lib/admin-audit";
import { cleanCustomerLogo, createCustomerLogo, listCustomerLogos } from "../../../../lib/customer-logos";
import { jsonError, jsonOk } from "../../_utils/json";
import { isTrustedOrigin } from "../../../../lib/origin-guard";

export const runtime = "nodejs";

export async function GET() {
  const admin = await requirePlatformAdmin("content");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  return jsonOk(await listCustomerLogos());
}

export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);

  const admin = await requirePlatformAdmin("content");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const cleaned = cleanCustomerLogo(body ?? {});
  if (!cleaned.ok) return jsonError(cleaned.error, 400);

  const item = await createCustomerLogo(cleaned.data);
  if (!item) return jsonError("وصلت للحد الأقصى من الشعارات", 400);
  await recordAdminAction(admin, "create-customer-logo", { type: "customer-logo", id: item.id }, JSON.stringify({ name: item.name }));
  return jsonOk(item);
}
