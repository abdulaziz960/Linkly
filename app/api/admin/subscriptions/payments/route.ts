import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { getSubscriptionPayments } from "../../../../../lib/subscriptions";
import { NextRequest } from "next/server";
import { recordAdminAction } from "../../../../../lib/admin-audit";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { setTestPayment } from "../../../../../lib/test-payments";
import { jsonError, jsonOk } from "../../../_utils/json";

export const runtime = "nodejs";

export async function GET() {
  const admin = await requirePlatformAdmin("billing");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  return jsonOk(await getSubscriptionPayments());
}

/** Marks a completed payment as a test one (left out of every total), or back to real. */
export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);

  const admin = await requirePlatformAdmin("billing");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);

  const body = ((await request.json().catch(() => null)) ?? {}) as { id?: unknown; test?: unknown };
  if (typeof body.id !== "string" || typeof body.test !== "boolean") return jsonError("طلب غير صالح", 400);
  if (!(await setTestPayment(body.id, body.test, admin.name))) return jsonError("الدفعة غير موجودة أو ليست مكتملة", 404);

  await recordAdminAction(admin, body.test ? "mark-test-payment" : "unmark-test-payment", { type: "payment", id: body.id });
  return jsonOk({ id: body.id, test: body.test });
}
