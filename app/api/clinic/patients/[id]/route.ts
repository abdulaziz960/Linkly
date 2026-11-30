import { NextRequest } from "next/server";
import { addPatientNote, deletePatient, openPatient, savePatient } from "../../../../../lib/clinic-patients";
import { jsonError, jsonOk } from "../../../_utils/json";
import { OWNER_ROLE } from "../../_access";
import { medicalUser } from "../_medical";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const auth = await medicalUser(request);
  if (auth.error) return auth.error;
  const patient = await openPatient(auth.user!, (await params).id);
  if (!patient) return jsonError("الملف غير موجود", 404);
  const response = jsonOk({ patient });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function PUT(request: NextRequest, { params }: Context) {
  const auth = await medicalUser(request, true);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as Parameters<typeof savePatient>[1] | null;
  const result = await savePatient(auth.user!, body ?? {}, (await params).id);
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({ id: result.id });
}

/** Adds a visit note. */
export async function POST(request: NextRequest, { params }: Context) {
  const auth = await medicalUser(request, true);
  if (auth.error) return auth.error;
  const body = (await request.json().catch(() => null)) as { visitDate?: string; doctorName?: string; note?: string } | null;
  const result = await addPatientNote(auth.user!, (await params).id, body ?? {});
  if (!result.ok) return jsonError(result.error, 400);
  return jsonOk({});
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const auth = await medicalUser(request, true);
  if (auth.error) return auth.error;
  if (auth.user!.role !== OWNER_ROLE) return jsonError("حذف الملف متاح لمالك الحساب فقط", 403);
  if (!(await deletePatient(auth.user!, (await params).id))) return jsonError("الملف غير موجود", 404);
  return jsonOk({});
}
