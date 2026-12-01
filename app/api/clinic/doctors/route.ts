import { NextRequest } from "next/server";
import { deleteDoctor, listClinicBranches, listDoctors, saveDoctor, setTimeOff, type DoctorInput } from "../../../../lib/clinic";
import { jsonError, jsonOk } from "../../_utils/json";
import { clinicUser, OWNER_ROLE } from "../_access";
import { planLimitBlockedMessage } from "../../../../lib/plan-access-server";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const auth = await clinicUser(request);
  if (auth.error) return auth.error;
  const [doctors, branches] = await Promise.all([listDoctors(auth.user!.tenantId), listClinicBranches(auth.user!.tenantId)]);
  return jsonOk({ doctors, branches });
}

/** Doctors and their hours are managed by the owner or a supervisor. */
async function manager(request: NextRequest) {
  const auth = await clinicUser(request, { write: true });
  if (!auth.error && auth.user!.role !== OWNER_ROLE && auth.user!.role !== "مشرف") return { error: jsonError("إدارة الأطباء متاحة لمالك الحساب والمشرف", 403) };
  return auth;
}

export async function POST(request: NextRequest) {
  const auth = await manager(request);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as DoctorInput | null;
  const full = await planLimitBlockedMessage(auth.user!.tenantId, "doctors");
  if (full) return jsonError(full, 403);
  const result = await saveDoctor(auth.user!.tenantId, body ?? {});
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({ doctor: result.doctor });
}

export async function PUT(request: NextRequest) {
  const auth = await manager(request);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as (DoctorInput & { id?: string }) | null;
  const result = await saveDoctor(auth.user!.tenantId, body ?? {}, String(body?.id ?? ""));
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({ doctor: result.doctor });
}

/** A day away (or back). */
export async function PATCH(request: NextRequest) {
  const auth = await manager(request);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as { id?: string; date?: string; off?: boolean } | null;
  const result = await setTimeOff(auth.user!.tenantId, String(body?.id ?? ""), body?.date, body?.off !== false);
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({ booked: result.booked });
}

export async function DELETE(request: NextRequest) {
  const auth = await manager(request);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as { id?: string } | null;
  const result = await deleteDoctor(auth.user!.tenantId, String(body?.id ?? ""));
  if (!result.ok) return jsonError(result.error, 409);
  return jsonOk({});
}
