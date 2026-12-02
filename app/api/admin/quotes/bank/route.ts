import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../../lib/admin-audit";
import { isTrustedOrigin } from "../../../../../lib/origin-guard";
import { saveBankDetails } from "../../../../../lib/quotes/bank-store";
import { jsonError, jsonOk } from "../../../_utils/json";

export const runtime = "nodejs";

/** بيانات الحساب البنكي التي تظهر للعميل في عروض السعر. */
export async function PUT(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("billing");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return jsonError("بيانات غير صالحة", 400);
  const result = await saveBankDetails(body);
  if (!result.ok) return jsonError(result.error, 400);
  // Where clients send money: every change is on the record, with the account it was changed to.
  await recordAdminAction(admin, "update-quote-bank", { type: "quote", id: "bank" }, JSON.stringify({ bank: result.bank.bankName, ibanEnd: result.bank.iban.slice(-4) }));
  return jsonOk({ bank: result.bank });
}
