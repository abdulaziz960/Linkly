import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { decryptSecret, encryptSecret } from "./secret-storage";
import { isValidDate } from "./crm-visits";

/**
 * The patient file of a clinic: basic medical details and a note per visit.
 *
 * Health data is sensitive, so: only the account owner and the employees the owner names may open a file; the
 * medical fields are encrypted in the database; every opening and change is written to an access log; and
 * nothing here is ever given to the AI, to webhooks or to the public API. Visit notes are only added, never
 * edited, so the history of a file stays what it was.
 */

export const BLOOD_TYPES = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
const MAX_PATIENTS_LISTED = 200;
/** Re-opening the same file within this window is one log line, not one per refresh. */
const VIEW_LOG_WINDOW_MS = 5 * 60_000;

let ready: Promise<void> | null = null;
function ensureTables() {
  ready ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_patients (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      medical TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS clinic_patients_tenant ON clinic_patients (tenant_id, updated_at)`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_patient_notes (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      patient_id TEXT NOT NULL,
      visit_date TEXT NOT NULL,
      doctor_name TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS clinic_patient_notes_patient ON clinic_patient_notes (tenant_id, patient_id)`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_medical_staff (
      tenant_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      PRIMARY KEY (tenant_id, employee_id)
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS clinic_medical_access (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      patient_id TEXT NOT NULL,
      actor_email TEXT NOT NULL,
      actor_name TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS clinic_medical_access_patient ON clinic_medical_access (tenant_id, patient_id, at)`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

export type MedicalViewer = { tenantId: string; email: string; name: string; role: string };

export async function listMedicalStaff(tenantId: string): Promise<string[]> {
  await ensureTables();
  const rows = await prisma.$queryRaw<Array<{ employee_id: string }>>`SELECT employee_id FROM clinic_medical_staff WHERE tenant_id = ${tenantId}`;
  return rows.map((row) => row.employee_id);
}

/** The owner chooses who, besides themselves, may open patient files. */
export async function saveMedicalStaff(tenantId: string, employeeIds: unknown): Promise<string[]> {
  await ensureTables();
  const wanted = Array.isArray(employeeIds) ? employeeIds.filter((id): id is string => typeof id === "string").slice(0, 200) : [];
  const own = wanted.length ? await prisma.employee.findMany({ where: { tenantId, id: { in: wanted } }, select: { id: true } }) : [];
  await prisma.$executeRaw`DELETE FROM clinic_medical_staff WHERE tenant_id = ${tenantId}`;
  for (const employee of own) await prisma.$executeRaw`INSERT INTO clinic_medical_staff (tenant_id, employee_id) VALUES (${tenantId}, ${employee.id})`;
  return own.map((employee) => employee.id);
}

export async function canOpenMedicalFiles(viewer: MedicalViewer): Promise<boolean> {
  if (viewer.role === "مالك الحساب") return true;
  const employee = await prisma.employee.findFirst({ where: { tenantId: viewer.tenantId, email: viewer.email }, select: { id: true } });
  return Boolean(employee && (await listMedicalStaff(viewer.tenantId)).includes(employee.id));
}

async function log(viewer: MedicalViewer, patientId: string, action: "view" | "create" | "update" | "note" | "delete", now = new Date()) {
  if (action === "view") {
    const since = new Date(now.getTime() - VIEW_LOG_WINDOW_MS).toISOString();
    const recent = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM clinic_medical_access WHERE tenant_id = ${viewer.tenantId} AND patient_id = ${patientId} AND actor_email = ${viewer.email} AND action = 'view' AND at >= ${since} LIMIT 1`;
    if (recent[0]) return;
  }
  await prisma.$executeRaw`INSERT INTO clinic_medical_access (id, tenant_id, patient_id, actor_email, actor_name, action, at) VALUES (${`cma-${randomUUID()}`}, ${viewer.tenantId}, ${patientId}, ${viewer.email}, ${viewer.name}, ${action}, ${now.toISOString()})`;
}

export type MedicalDetails = { birthDate: string; gender: "" | "ذكر" | "أنثى"; bloodType: string; allergies: string; chronic: string; medications: string; notes: string };
export type PatientSummary = { id: string; name: string; phone: string; updatedAt: string };
export type PatientNote = { id: string; visitDate: string; doctorName: string; note: string; author: string; createdAt: string };
export type PatientFile = PatientSummary & { medical: MedicalDetails; notes: PatientNote[]; access: Array<{ name: string; action: string; at: string }> };

const EMPTY_MEDICAL: MedicalDetails = { birthDate: "", gender: "", bloodType: "", allergies: "", chronic: "", medications: "", notes: "" };
const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max) : "");

function readMedical(stored: string): MedicalDetails {
  if (!stored) return { ...EMPTY_MEDICAL };
  try {
    return { ...EMPTY_MEDICAL, ...JSON.parse(decryptSecret(stored)) };
  } catch (error) {
    console.error("A patient file could not be read", error);
    throw new Error("تعذر قراءة الملف الطبي");
  }
}

function cleanMedical(input: Partial<Record<keyof MedicalDetails, unknown>>): MedicalDetails {
  const birthDate = text(input.birthDate, 10);
  const gender = input.gender === "ذكر" || input.gender === "أنثى" ? input.gender : "";
  const bloodType = (BLOOD_TYPES as readonly string[]).includes(String(input.bloodType)) ? String(input.bloodType) : "";
  return {
    birthDate: isValidDate(birthDate) ? birthDate : "", gender, bloodType,
    allergies: text(input.allergies, 1000), chronic: text(input.chronic, 1000), medications: text(input.medications, 1000), notes: text(input.notes, 3000)
  };
}

type PatientRow = { id: string; name: string; phone: string; medical: string; updated_at: string };

export async function listPatients(tenantId: string, query = ""): Promise<PatientSummary[]> {
  await ensureTables();
  const q = query.trim().slice(0, 60).replace(/[\\%_]/g, "");
  const like = `%${q}%`;
  const rows = q
    ? await prisma.$queryRaw<PatientRow[]>`SELECT id, name, phone, medical, updated_at FROM clinic_patients WHERE tenant_id = ${tenantId} AND (name LIKE ${like} OR phone LIKE ${like}) ORDER BY updated_at DESC LIMIT ${MAX_PATIENTS_LISTED}`
    : await prisma.$queryRaw<PatientRow[]>`SELECT id, name, phone, medical, updated_at FROM clinic_patients WHERE tenant_id = ${tenantId} ORDER BY updated_at DESC LIMIT ${MAX_PATIENTS_LISTED}`;
  return rows.map((row) => ({ id: row.id, name: row.name, phone: row.phone, updatedAt: row.updated_at }));
}

async function findRow(tenantId: string, id: string) {
  await ensureTables();
  const rows = await prisma.$queryRaw<PatientRow[]>`SELECT id, name, phone, medical, updated_at FROM clinic_patients WHERE id = ${id} AND tenant_id = ${tenantId} LIMIT 1`;
  return rows[0] ?? null;
}

/** Opens a file (and writes that it was opened). The access log itself is shown to the owner only. */
export async function openPatient(viewer: MedicalViewer, id: string): Promise<PatientFile | null> {
  const row = await findRow(viewer.tenantId, id);
  if (!row) return null;
  await log(viewer, id, "view");
  const notes = await prisma.$queryRaw<Array<{ id: string; visit_date: string; doctor_name: string; note: string; author: string; created_at: string }>>`SELECT id, visit_date, doctor_name, note, author, created_at FROM clinic_patient_notes WHERE tenant_id = ${viewer.tenantId} AND patient_id = ${id} ORDER BY visit_date DESC, created_at DESC LIMIT 500`;
  const access = viewer.role === "مالك الحساب"
    ? await prisma.$queryRaw<Array<{ actor_name: string; actor_email: string; action: string; at: string }>>`SELECT actor_name, actor_email, action, at FROM clinic_medical_access WHERE tenant_id = ${viewer.tenantId} AND patient_id = ${id} ORDER BY at DESC LIMIT 50`
    : [];
  return {
    id: row.id, name: row.name, phone: row.phone, updatedAt: row.updated_at, medical: readMedical(row.medical),
    notes: notes.map((note) => ({ id: note.id, visitDate: note.visit_date, doctorName: note.doctor_name, note: decryptSecret(note.note), author: note.author, createdAt: note.created_at })),
    access: access.map((entry) => ({ name: entry.actor_name || entry.actor_email, action: entry.action, at: entry.at }))
  };
}

export async function savePatient(viewer: MedicalViewer, input: { name?: unknown; phone?: unknown; medical?: Partial<Record<keyof MedicalDetails, unknown>> }, id?: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  await ensureTables();
  const existing = id ? await findRow(viewer.tenantId, id) : null;
  if (id && !existing) return { ok: false, error: "الملف غير موجود" };
  const name = text(input.name ?? existing?.name, 100);
  const phone = text(input.phone ?? existing?.phone, 30);
  if (name.length < 2) return { ok: false, error: "اكتب اسم المراجع" };
  const duplicate = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM clinic_patients WHERE tenant_id = ${viewer.tenantId} AND name = ${name} AND phone = ${phone} AND id <> ${id ?? ""} LIMIT 1`;
  if (duplicate[0]) return { ok: false, error: "يوجد ملف بالاسم والجوال نفسيهما" };
  const medical = input.medical ? cleanMedical(input.medical) : existing ? readMedical(existing.medical) : { ...EMPTY_MEDICAL };
  const stored = encryptSecret(JSON.stringify(medical));
  const now = new Date().toISOString();
  const patientId = id ?? `pat-${randomUUID()}`;
  if (id) await prisma.$executeRaw`UPDATE clinic_patients SET name = ${name}, phone = ${phone}, medical = ${stored}, updated_at = ${now} WHERE id = ${id} AND tenant_id = ${viewer.tenantId}`;
  else await prisma.$executeRaw`INSERT INTO clinic_patients (id, tenant_id, name, phone, medical, created_at, updated_at) VALUES (${patientId}, ${viewer.tenantId}, ${name}, ${phone}, ${stored}, ${now}, ${now})`;
  await log(viewer, patientId, id ? "update" : "create");
  return { ok: true, id: patientId };
}

export async function addPatientNote(viewer: MedicalViewer, patientId: string, input: { visitDate?: unknown; doctorName?: unknown; note?: unknown }): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await findRow(viewer.tenantId, patientId))) return { ok: false, error: "الملف غير موجود" };
  const note = text(input.note, 3000);
  if (!note) return { ok: false, error: "اكتب الملاحظة" };
  const visitDate = text(input.visitDate, 10);
  if (!isValidDate(visitDate)) return { ok: false, error: "تاريخ الزيارة غير صالح" };
  const now = new Date().toISOString();
  await prisma.$executeRaw`INSERT INTO clinic_patient_notes (id, tenant_id, patient_id, visit_date, doctor_name, note, author, created_at) VALUES (${`pn-${randomUUID()}`}, ${viewer.tenantId}, ${patientId}, ${visitDate}, ${text(input.doctorName, 60)}, ${encryptSecret(note)}, ${viewer.name}, ${now})`;
  await prisma.$executeRaw`UPDATE clinic_patients SET updated_at = ${now} WHERE id = ${patientId} AND tenant_id = ${viewer.tenantId}`;
  await log(viewer, patientId, "note");
  return { ok: true };
}

/** Removes a file and its notes (the owner only, enforced by the caller). The access log stays, as a record that it existed. */
export async function deletePatient(viewer: MedicalViewer, id: string): Promise<boolean> {
  if (!(await findRow(viewer.tenantId, id))) return false;
  await prisma.$executeRaw`DELETE FROM clinic_patient_notes WHERE tenant_id = ${viewer.tenantId} AND patient_id = ${id}`;
  await prisma.$executeRaw`DELETE FROM clinic_patients WHERE tenant_id = ${viewer.tenantId} AND id = ${id}`;
  await log(viewer, id, "delete");
  return true;
}
