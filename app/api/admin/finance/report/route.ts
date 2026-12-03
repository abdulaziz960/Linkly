import { NextRequest } from "next/server";
import { requirePlatformAdmin } from "../../../../../lib/admin-auth";
import { isMonth } from "../../../../../lib/finance-report";
import { buildFinanceReportHtml } from "../../../../../lib/finance-report-html";
import { loadFinanceMonth } from "../../../../../lib/finance-store";
import { jsonError } from "../../../_utils/json";

export const runtime = "nodejs";

/** GET /api/admin/finance/report?month=2026-11&print=1 - the printable monthly report. */
export async function GET(request: NextRequest) {
  const admin = await requirePlatformAdmin("billing");
  if (!admin) return jsonError("لا تملك صلاحية الوصول", 403);
  const month = request.nextUrl.searchParams.get("month");
  if (!isMonth(month)) return jsonError("الشهر غير صحيح", 400);
  const html = buildFinanceReportHtml(await loadFinanceMonth(month), { generatedAt: new Date(), autoPrint: request.nextUrl.searchParams.get("print") === "1" });
  return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
