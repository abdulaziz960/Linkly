import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import { recordAdminAction } from "../../../../lib/admin-audit";
import { monthLabel, readMonthInput } from "../../../../lib/finance-report";
import { saveFinanceMonth } from "../../../../lib/finance-store";
import { isTrustedOrigin } from "../../../../lib/origin-guard";
import { jsonError, jsonOk } from "../../_utils/json";

export const runtime = "nodejs";

/** مصروفات الشهر وملاحظاته. */
export async function PUT(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError("الطلب مرفوض (مصدر غير موثوق)", 403);
  const admin = await requirePlatformAdmin("billing");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const input = readMonthInput(await request.json().catch(() => null));
  if (!input.ok) return jsonError(input.error, 400);
  await saveFinanceMonth(input.value, admin.email);
  const total = input.value.expenses.reduce((sum, line) => sum + line.amount, 0);
  await recordAdminAction(admin, "update-finance-month", { type: "finance", id: input.value.month }, `${monthLabel(input.value.month)}: ${input.value.expenses.length} بند مصروفات بمجموع ${total.toFixed(2)} ريال`);
  return jsonOk({ month: input.value.month });
}
