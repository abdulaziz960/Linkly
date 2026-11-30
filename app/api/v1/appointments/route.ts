import { NextRequest, NextResponse } from "next/server";
import { listAppointments, publicAppointment, addDays } from "../../../../lib/clinic";
import { isValidDate, todayInRiyadh } from "../../../../lib/crm-visits";
import { authenticateApiRequest } from "../../../../lib/developer-api";
import { consumeRateLimit } from "../../../../lib/rate-limit";
import { withCors } from "../../_utils/cors";

export const runtime = "nodejs";

export async function OPTIONS() {
  return withCors(new NextResponse(null, { status: 204 }));
}

/** Clinic appointments for an outside system: ?from=YYYY-MM-DD&to=YYYY-MM-DD (today and the next 30 days by default, 92 days at most). */
export async function GET(request: NextRequest) {
  const auth = await authenticateApiRequest(request);
  if (!auth) return withCors(NextResponse.json({ ok: false, error: "Invalid or missing API key" }, { status: 401 }));
  const rateLimit = await consumeRateLimit("public-api", auth.rawKey, 60, 60_000);
  if (!rateLimit.allowed) {
    return withCors(NextResponse.json({ ok: false, error: "Too many requests" }, { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } }));
  }
  const params = new URL(request.url).searchParams;
  const from = params.get("from") ?? todayInRiyadh();
  const to = params.get("to") ?? addDays(isValidDate(from) ? from : todayInRiyadh(), 30);
  if (!isValidDate(from) || !isValidDate(to) || to < from || to > addDays(from, 92)) {
    return withCors(NextResponse.json({ ok: false, error: "Invalid date range (from and to as YYYY-MM-DD, 92 days at most)" }, { status: 400 }));
  }
  const appointments = await listAppointments(auth.tenantId, { from, to });
  return withCors(NextResponse.json({ ok: true, data: appointments.map(publicAppointment) }));
}
