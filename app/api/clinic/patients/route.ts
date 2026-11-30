import { NextRequest } from "next/server";
import { canOpenMedicalFiles, listMedicalStaff, listPatients, saveMedicalStaff, savePatient } from "../../../../lib/clinic-patients";
import { prisma } from "../../../../lib/prisma";
import { jsonError, jsonOk } from "../../_utils/json";
import { clinicUser, OWNER_ROLE } from "../_access";
import { medicalUser } from "./_medical";

export const runtime = "nodejs";

/** The files (names and phones only), and for the owner who else may open them. */
export async function GET(request: NextRequest) {
  const auth = await medicalUser(request);
  if (auth.error) return auth.error;
  const user = auth.user!;
  const patients = await listPatients(user.tenantId, new URL(request.url).searchParams.get("q") ?? "");
  if (user.role !== OWNER_ROLE) return jsonOk({ patients, staff: null });
  const [allowed, employees] = await Promise.all([
    listMedicalStaff(user.tenantId),
    prisma.employee.findMany({ where: { tenantId: user.tenantId, role: { not: OWNER_ROLE } }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } })
  ]);
  return jsonOk({ patients, staff: { allowed, employees } });
}

export async function POST(request: NextRequest) {
  const auth = await medicalUser(request, true);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as Parameters<typeof savePatient>[1] | null;
  const result = await savePatient(auth.user!, body ?? {});
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({ id: result.id });
}

/** Who may open the files (owner only). */
export async function PUT(request: NextRequest) {
  const auth = await clinicUser(request, { write: true });
  if (auth.error) return auth.error;
  if (auth.user!.role !== OWNER_ROLE || !(await canOpenMedicalFiles(auth.user!))) return jsonError("متاح لمالك الحساب فقط", 403);
  const body = (await request.json().catch(() => null)) as { employeeIds?: unknown } | null;
  return jsonOk({ allowed: await saveMedicalStaff(auth.user!.tenantId, body?.employeeIds) });
}
