import { NextRequest } from "next/server";
import { canOpenMedicalFiles } from "../../../../lib/clinic-patients";
import { jsonError } from "../../_utils/json";
import { clinicUser } from "../_access";

/** A clinic user the owner allows into the medical files. */
export async function medicalUser(request: NextRequest, write = false) {
  const auth = await clinicUser(request, { write });
  if (auth.error) return auth;
  if (!(await canOpenMedicalFiles(auth.user!))) return { error: jsonError("الملفات الطبية متاحة لمن يحدده مالك الحساب فقط", 403) };
  return auth;
}
