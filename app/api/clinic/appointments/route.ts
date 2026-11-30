import { NextRequest } from "next/server";
import { announce, bookAppointment, freeSlots, getAppointment, listAppointments, listDoctors, moveAppointment, slotsOfDay } from "../../../../lib/clinic";
import { isValidDate, todayInRiyadh, updateVisitStatus } from "../../../../lib/crm-visits";
import { leadWhatsappNumber } from "../../../../lib/phone-format";
import { prisma } from "../../../../lib/prisma";
import { jsonError, jsonOk } from "../../_utils/json";
import { clinicUser } from "../_access";

export const runtime = "nodejs";

/** One day of the clinic: every doctor with their time slots, the appointments, and what is still free. */
export async function GET(request: NextRequest) {
  const auth = await clinicUser(request);
  if (auth.error) return auth.error;
  const tenantId = auth.user!.tenantId;
  const asked = new URL(request.url).searchParams.get("date");
  const date = isValidDate(asked) ? asked : todayInRiyadh();
  const [doctors, appointments] = await Promise.all([listDoctors(tenantId), listAppointments(tenantId, { from: date, to: date })]);
  const shown = await Promise.all(doctors
    // A switched-off doctor still shows on a day they have appointments.
    .filter((doctor) => doctor.active || appointments.some((visit) => visit.doctorId === doctor.id))
    .map(async (doctor) => ({
      id: doctor.id, name: doctor.name, specialty: doctor.specialty, branchName: doctor.branchName, slotMinutes: doctor.slotMinutes,
      away: doctor.timeOff.includes(date),
      slots: slotsOfDay(doctor, date),
      free: doctor.active ? await freeSlots(tenantId, doctor, date) : []
    })));
  return jsonOk({ date, doctors: shown, appointments });
}

async function conversationOf(tenantId: string, rawPhone: string): Promise<string> {
  const phones = [...new Set([rawPhone.trim(), leadWhatsappNumber(rawPhone)].filter(Boolean))];
  if (!phones.length) return "";
  const conversation = await prisma.conversation.findFirst({ where: { tenantId, customer: { phone: { in: phones } } }, orderBy: { lastActivityAt: "desc" }, select: { id: true } });
  return conversation?.id ?? "";
}

const CONFLICTS = new Set(["taken", "patient_busy", "not_found"]);

export async function POST(request: NextRequest) {
  const auth = await clinicUser(request, { write: true });
  if (auth.error) return auth.error;
  const user = auth.user!;
  const body = (await request.json().catch(() => null)) as { doctorId?: string; date?: string; time?: string; patientName?: string; patientPhone?: string; notes?: string } | null;
  const rawPhone = String(body?.patientPhone ?? "").trim();
  const conversationId = await conversationOf(user.tenantId, rawPhone);
  const result = await bookAppointment({
    tenantId: user.tenantId,
    doctorId: String(body?.doctorId ?? ""),
    date: String(body?.date ?? ""),
    time: String(body?.time ?? ""),
    patientName: body?.patientName,
    // Kept in WhatsApp's form, so the reminder reaches it and the patient's own chat finds the appointment.
    patientPhone: rawPhone ? leadWhatsappNumber(rawPhone) || rawPhone : "",
    conversationId,
    bookedBy: user.name || "موظف",
    employee: user.name || "",
    notes: body?.notes
  });
  if (!result.ok) return jsonError(result.message, CONFLICTS.has(result.reason) ? 409 : 400);
  return jsonOk({ visit: result.visit });
}

/** Moves an appointment (doctor / day / time) or changes its status. */
export async function PATCH(request: NextRequest) {
  const auth = await clinicUser(request, { write: true });
  if (auth.error) return auth.error;
  const user = auth.user!;
  const body = (await request.json().catch(() => null)) as { id?: string; status?: string; doctorId?: string; date?: string; time?: string } | null;
  const id = String(body?.id ?? "");
  if (!(await getAppointment(user.tenantId, id))) return jsonError("الموعد غير موجود", 404);
  if (body?.status !== undefined) {
    const changed = await updateVisitStatus(user.tenantId, id, body.status, user.name);
    if (!changed.ok) return jsonError(changed.error, 400);
    const visit = (await getAppointment(user.tenantId, id))!;
    await announce(user.tenantId, "appointment.updated", visit);
    return jsonOk({ visit });
  }
  const moved = await moveAppointment({ tenantId: user.tenantId, visitId: id, doctorId: String(body?.doctorId ?? ""), date: String(body?.date ?? ""), time: String(body?.time ?? ""), actor: user.name || "موظف" });
  if (!moved.ok) return jsonError(moved.message, CONFLICTS.has(moved.reason) ? 409 : 400);
  return jsonOk({ visit: moved.visit });
}
