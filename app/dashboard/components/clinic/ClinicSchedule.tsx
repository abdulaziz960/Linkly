"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import CustomSelect from "../../../components/CustomSelect";
import { useLanguage } from "../../i18n";
import ClinicModal from "./ClinicModal";
import { addDays, clinicApi, clockLabel, monthDay, riyadhToday, weekdayName } from "./api";
import styles from "./clinic.module.css";

type Column = { id: string; name: string; specialty: string; branchName: string; slotMinutes: number; away: boolean; slots: string[]; free: string[] };
type Appointment = { id: string; doctorId: string; doctorName: string; date: string; time: string; status: string; customerName: string; customerPhone: string; bookedBy: string; notes: string; confirmedAt: string };
type Day = { date: string; doctors: Column[]; appointments: Appointment[] };

const STATUS_CLASS: Record<string, string> = { "محجوز": styles.booked, "تم الحضور": styles.came, "لم يحضر": styles.missed, "ملغي": styles.cancelled };
const STATUS_EN: Record<string, string> = { "محجوز": "Booked", "تم الحضور": "Came", "لم يحضر": "No-show", "ملغي": "Cancelled" };

/** One day of the clinic: a column per doctor, a row per time. A held time can't be booked twice. */
export default function ClinicSchedule({ onManageDoctors }: { onManageDoctors: () => void }) {
  const { t, language } = useLanguage();
  const today = riyadhToday();
  const [date, setDate] = useState(today);
  const [day, setDay] = useState<Day | null>(null);
  const [branch, setBranch] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [error, setError] = useState("");
  const [booking, setBooking] = useState<{ doctor: Column; time: string } | null>(null);
  const [form, setForm] = useState({ patientName: "", patientPhone: "", notes: "" });
  const [open, setOpen] = useState<Appointment | null>(null);
  const [move, setMove] = useState<{ doctorId: string; date: string; time: string; free: Column[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const label = (status: string) => (language === "en" ? STATUS_EN[status] ?? status : status === "تم الحضور" ? "حضر" : status);

  const load = useCallback(async (wanted: string) => {
    const result = await clinicApi<Day>(`/api/clinic/appointments?date=${wanted}`);
    if (result.ok) setDay(result.data);
    else setError(result.error);
  }, []);
  useEffect(() => {
    void load(date);
    // A booking made by a patient in the chat shows up without reloading the page.
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(date); }, 30_000);
    return () => window.clearInterval(timer);
  }, [date, load]);

  const current = day?.date === date ? day : null;
  const columns = useMemo(() => (current?.doctors ?? []).filter((doctor) => (!branch || doctor.branchName === branch) && (!specialty || doctor.specialty === specialty)), [current, branch, specialty]);
  const shownIds = new Set(columns.map((doctor) => doctor.id));
  const appointments = (current?.appointments ?? []).filter((visit) => shownIds.has(visit.doctorId));
  // Every time any shown doctor works, plus the times of appointments that fall outside today's hours (the hours changed since).
  const times = useMemo(() => [...new Set([...columns.flatMap((doctor) => doctor.slots), ...appointments.filter((visit) => visit.status !== "ملغي").map((visit) => visit.time)])].sort(), [columns, appointments]);
  const count = (status: string) => appointments.filter((visit) => visit.status === status).length;
  const freeCount = columns.reduce((sum, doctor) => sum + doctor.free.length, 0);
  const unique = (key: "branchName" | "specialty") => [...new Set((current?.doctors ?? []).map((doctor) => doctor[key]).filter(Boolean))];

  async function book() {
    if (!booking) return;
    setBusy(true);
    setError("");
    const result = await clinicApi("/api/clinic/appointments", "POST", { doctorId: booking.doctor.id, date, time: booking.time, ...form });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      void load(date);
      return;
    }
    setBooking(null);
    setForm({ patientName: "", patientPhone: "", notes: "" });
    await load(date);
  }

  async function change(payload: Record<string, unknown>) {
    if (!open) return;
    setBusy(true);
    setError("");
    const result = await clinicApi("/api/clinic/appointments", "PATCH", { id: open.id, ...payload });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setOpen(null);
    setMove(null);
    await load(date);
  }

  /** The free times of every doctor on the day the appointment is being moved to. */
  async function loadMove(wanted: string, doctorId: string) {
    const result = await clinicApi<Day>(`/api/clinic/appointments?date=${wanted}`);
    setMove({ date: wanted, doctorId, time: "", free: result.ok ? result.data.doctors : [] });
  }

  const moveDoctor = move?.free.find((doctor) => doctor.id === move.doctorId);

  return (
    <div className={styles.stack}>
      <div className={styles.stats}>
        {[[t("مواعيد اليوم المحدد", "Appointments that day"), appointments.filter((visit) => visit.status !== "ملغي").length], [t("أوقات متاحة", "Free times"), freeCount], [t("حضر", "Came"), count("تم الحضور")], [t("لم يحضر", "No-show"), count("لم يحضر")]].map(([name, value]) => (
          <div className={styles.card} key={name}><small>{name}</small><b>{value}</b></div>
        ))}
      </div>
      <div className={styles.days} role="group" aria-label={t("اختيار اليوم", "Choose a day")}>
        {Array.from({ length: 8 }, (_, index) => addDays(today, index)).map((item, index) => (
          <button key={item} type="button" className={styles.day} aria-pressed={date === item} onClick={() => { setDate(item); setError(""); }}>
            <small>{index === 0 ? t("اليوم", "Today") : index === 1 ? t("غدًا", "Tomorrow") : weekdayName(item, language)}</small>
            <b>{monthDay(item, language)}</b>
          </button>
        ))}
      </div>
      <div className={styles.toolbar}>
        <label>{t("تاريخ آخر", "Another date")} <input type="date" className={styles.field} style={{ width: "auto" }} value={date} onChange={(event) => { if (event.target.value) setDate(event.target.value); }} /></label>
        <div className={styles.grow}>
          {unique("specialty").length > 1 ? <CustomSelect ariaLabel={t("التخصص", "Specialty")} value={specialty} onChange={setSpecialty} options={[{ value: "", label: t("كل التخصصات", "All specialties") }, ...unique("specialty").map((item) => ({ value: item, label: item }))]} /> : null}
          {unique("branchName").length > 1 ? <CustomSelect ariaLabel={t("الفرع", "Branch")} value={branch} onChange={setBranch} options={[{ value: "", label: t("كل الفروع", "All branches") }, ...unique("branchName").map((item) => ({ value: item, label: item }))]} /> : null}
        </div>
      </div>
      {error && !booking && !open ? <p role="alert" className={styles.error}>{error}</p> : null}

      {!current ? <p className={styles.muted}>{t("جارٍ التحميل…", "Loading…")}</p> : !current.doctors.length ? (
        <div className={`${styles.card} ${styles.empty}`}>
          <p>{t("ابدأ بإضافة الأطباء ودوامهم، فتتولّد أوقات المواعيد تلقائيًا.", "Start by adding doctors and their hours; the appointment times follow from them.")}</p>
          <button type="button" className="btn primary" onClick={onManageDoctors}>{t("إضافة طبيب", "Add a doctor")}</button>
        </div>
      ) : !times.length ? (
        <div className={`${styles.card} ${styles.empty}`}>{t("لا يوجد دوام في هذا اليوم.", "No one works on this day.")}</div>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.grid}>
            <thead>
              <tr>
                <th scope="col">{t("الوقت", "Time")}</th>
                {columns.map((doctor) => <th scope="col" key={doctor.id}>{doctor.name}<small>{[doctor.specialty, doctor.branchName, doctor.away ? t("في إجازة", "Away") : ""].filter(Boolean).join(" · ")}</small></th>)}
              </tr>
            </thead>
            <tbody>
              {times.map((time) => (
                <tr key={time}>
                  <th scope="row" className={styles.time}>{clockLabel(time, language)}</th>
                  {columns.map((doctor) => {
                    const here = appointments.filter((visit) => visit.doctorId === doctor.id && visit.time === time);
                    const live = here.filter((visit) => visit.status !== "ملغي");
                    const free = doctor.free.includes(time);
                    return (
                      <td key={doctor.id}>
                        <div className={styles.cell}>
                          {live.map((visit) => (
                            <button key={visit.id} type="button" className={`${styles.slot} ${styles.taken} ${STATUS_CLASS[visit.status] ?? styles.booked}`} onClick={() => { setError(""); setMove(null); setOpen(visit); }}>
                              <span>{visit.customerName || visit.customerPhone}</span>
                              <span className={styles.badge}>{visit.status === "محجوز" && visit.confirmedAt ? t("أكد الحضور", "Confirmed") : label(visit.status)}</span>
                            </button>
                          ))}
                          {free ? (
                            <button type="button" className={`${styles.slot} ${styles.free}`} aria-label={t(`حجز ${clockLabel(time, language)} مع ${doctor.name}`, `Book ${clockLabel(time, language)} with ${doctor.name}`)} onClick={() => { setError(""); setBooking({ doctor, time }); }}>+ {t("متاح", "Free")}</button>
                          ) : !live.length ? <div className={`${styles.slot} ${styles.none}`}>{doctor.slots.includes(time) ? t("غير متاح", "Unavailable") : t("خارج الدوام", "Off hours")}</div> : null}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {appointments.some((visit) => visit.status === "ملغي") ? <p className={styles.muted}>{t(`مواعيد ملغاة في هذا اليوم: ${count("ملغي")}`, `Cancelled that day: ${count("ملغي")}`)}</p> : null}

      {booking ? (
        <ClinicModal title={t("حجز موعد", "Book an appointment")} onClose={() => setBooking(null)} footer={<>
          <button type="button" className="btn" onClick={() => setBooking(null)}>{t("إلغاء", "Cancel")}</button>
          <button type="button" className="btn primary" disabled={busy || (!form.patientName.trim() && !form.patientPhone.trim())} onClick={() => void book()}>{t("تأكيد الحجز", "Confirm")}</button>
        </>}>
          <p className={styles.muted}>{booking.doctor.name} · {weekdayName(date, language)} {monthDay(date, language)} · {clockLabel(booking.time, language)}</p>
          <label className={styles.label}>{t("اسم المراجع", "Patient name")}<input className={styles.field} autoFocus value={form.patientName} onChange={(event) => setForm({ ...form, patientName: event.target.value })} /></label>
          <label className={styles.label}>{t("جوال المراجع", "Patient phone")}<input className={styles.field} dir="ltr" inputMode="tel" placeholder="05XXXXXXXX" value={form.patientPhone} onChange={(event) => setForm({ ...form, patientPhone: event.target.value })} /></label>
          <label className={styles.label}>{t("ملاحظة للاستقبال (اختياري)", "Reception note (optional)")}<input className={styles.field} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
          {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        </ClinicModal>
      ) : null}

      {open ? (
        <ClinicModal title={t("الموعد", "Appointment")} onClose={() => { setOpen(null); setMove(null); }}>
          <div>
            <b>{open.customerName || open.customerPhone}</b> <bdi dir="ltr">{open.customerName ? open.customerPhone : ""}</bdi>
            <p className={styles.muted}>{open.doctorName} · {monthDay(open.date, language)} · {clockLabel(open.time, language)} · {label(open.status)}{open.confirmedAt ? ` · ${t("أكد الحضور", "Confirmed")}` : ""}</p>
            <p className={styles.muted}>{t("حجزه", "Booked by")}: {open.bookedBy}{open.notes ? ` · ${open.notes}` : ""}</p>
          </div>
          {open.status === "محجوز" ? (
            <>
              <div className={styles.actions}>
                <button type="button" className="btn primary" disabled={busy} onClick={() => void change({ status: "تم الحضور" })}>{t("حضر", "Came")}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => void change({ status: "لم يحضر" })}>{t("لم يحضر", "No-show")}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => void change({ status: "ملغي" })}>{t("إلغاء الموعد", "Cancel it")}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => void loadMove(open.date, open.doctorId)}>{t("نقل الموعد", "Move")}</button>
              </div>
              {move ? (
                <div className={styles.stack}>
                  <div className={styles.two}>
                    <label className={styles.label}>{t("اليوم الجديد", "New day")}<input type="date" className={styles.field} min={today} value={move.date} onChange={(event) => { if (event.target.value) void loadMove(event.target.value, move.doctorId); }} /></label>
                    <div className={styles.label}>{t("الطبيب", "Doctor")}<CustomSelect ariaLabel={t("الطبيب الجديد", "New doctor")} value={move.doctorId} onChange={(doctorId) => setMove({ ...move, doctorId, time: "" })} options={move.free.map((doctor) => ({ value: doctor.id, label: doctor.name }))} /></div>
                  </div>
                  <div className={styles.chips} style={{ justifyContent: "flex-start" }} role="group" aria-label={t("الأوقات المتاحة", "Free times")}>
                    {moveDoctor?.free.map((time) => <button key={time} type="button" className={styles.chip} aria-pressed={move.time === time} onClick={() => setMove({ ...move, time })}>{clockLabel(time, language)}</button>)}
                    {!moveDoctor?.free.length ? <p className={styles.muted}>{t("لا أوقات متاحة في هذا اليوم.", "No free times that day.")}</p> : null}
                  </div>
                  <button type="button" className="btn primary" disabled={busy || !move.time} onClick={() => void change({ doctorId: move.doctorId, date: move.date, time: move.time })}>{t("تأكيد النقل", "Confirm the move")}</button>
                </div>
              ) : null}
            </>
          ) : null}
          {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        </ClinicModal>
      ) : null}
    </div>
  );
}
