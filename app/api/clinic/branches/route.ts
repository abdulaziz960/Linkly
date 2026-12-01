import { NextRequest } from "next/server";
import { deleteClinicBranch, listClinicBranches, saveClinicBranch, type ClinicBranchInput } from "../../../../lib/clinic";
import { jsonError, jsonOk } from "../../_utils/json";
import { clinicUser, OWNER_ROLE } from "../_access";
import { planLimitBlockedMessage } from "../../../../lib/plan-access-server";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const auth = await clinicUser(request);
  if (auth.error) return auth.error;
  return jsonOk({ branches: await listClinicBranches(auth.user!.tenantId) });
}

/** Branches, like doctors, are managed by the owner or a supervisor. */
async function manager(request: NextRequest) {
  const auth = await clinicUser(request, { write: true });
  if (!auth.error && auth.user!.role !== OWNER_ROLE && auth.user!.role !== "مشرف") return { error: jsonError("إدارة الفروع متاحة لمالك الحساب والمشرف", 403) };
  return auth;
}

export async function POST(request: NextRequest) {
  const auth = await manager(request);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as ClinicBranchInput | null;
  const full = await planLimitBlockedMessage(auth.user!.tenantId, "clinicBranches");
  if (full) return jsonError(full, 403);
  const result = await saveClinicBranch(auth.user!.tenantId, body ?? {});
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({ branch: result.branch });
}

export async function PUT(request: NextRequest) {
  const auth = await manager(request);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as (ClinicBranchInput & { id?: string }) | null;
  const result = await saveClinicBranch(auth.user!.tenantId, body ?? {}, String(body?.id ?? ""));
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({ branch: result.branch });
}

export async function DELETE(request: NextRequest) {
  const auth = await manager(request);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as { id?: string } | null;
  const result = await deleteClinicBranch(auth.user!.tenantId, String(body?.id ?? ""));
  if (!result.ok) return jsonError(result.error, 409);
  return jsonOk({});
}
