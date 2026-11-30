"use client";

import { useCallback, useEffect, useState } from "react";
import CustomSelect from "../../../components/CustomSelect";
import { confirmDialog } from "../../../../lib/ui-dialogs";
import { useLanguage } from "../../i18n";
import { clinicSettingsChanged, useClinic } from "../../hooks/use-clinic";
import VisitReminderCard from "../VisitReminderCard";
import ClinicModal from "./ClinicModal";
import ClinicBranchForm, { NEW_BRANCH, type Branch } from "./ClinicBranchForm";
import { clinicApi, clockLabel, monthDay, riyadhToday, weekdayName } from "./api";
import styles from "./clinic.module.css";

type Period = { start: string; end: string };
type Doctor = { id: string; name: string; specialty: string; branchName: string; workDays: number[]; periods: Period[]; slotMinutes: number; active: boolean; timeOff: string[] };
type Draft = Omit<Doctor, "id" | "timeOff"> & { id: string };

const DAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const DAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SLOTS = [10, 15, 20, 30, 45, 60, 90];
const NEW: Draft = { id: "", name: "", specialty: "", branchName: "", workDays: [0, 1, 2, 3, 4], periods: [{ start: "16:00", end: "21:00" }, { start: "", end: "" }], slotMinutes: 30, active: true };

export default function ClinicDoctors() {
  const { t, language } = useLanguage();
  const clinic = useClinic();
  const [doctors, setDoctors] = useState<Doctor[] | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [addingBranch, setAddingBranch] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [away, setAway] = useState<Doctor | null>(null);
  const [awayDate, setAwayDate] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const days = language === "en" ? DAYS_EN : DAYS_AR;

  const load = useCallback(async () => {
    const result = await clinicApi<{ doctors: Doctor[]; branches: Branch[] }>("/api/clinic/doctors");
    if (!result.ok) return setError(result.error);
    setDoctors(result.data.doctors);
    setBranches(result.data.branches);
    setAway((current) => result.data.doctors.find((doctor) => doctor.id === current?.id) ?? null);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (!draft) return;
    setError("");
    const result = await clinicApi("/api/clinic/doctors", draft.id ? "PUT" : "POST", { ...draft, periods: draft.periods.filter((period) => period.start || period.end) });
    if (!result.ok) return setError(result.error);
    setDraft(null);
    await load();
  }

  async function remove(doctor: Doctor) {
    if (!(await confirmDialog(t(`حذف ${doctor.name}؟`, `Delete ${doctor.name}?`)))) return;
    setError("");
    const result = await clinicApi("/api/clinic/doctors", "DELETE", { id: doctor.id });
    if (!result.ok) setError(result.error);
    await load();
  }

  async function setOff(doctor: Doctor, date: string, off: boolean) {
    setError("");
    setNotice("");
    const result = await clinicApi<{ booked: number }>("/api/clinic/doctors", "PATCH", { id: doctor.id, date, off });
    if (!result.ok) return setError(result.error);
    if (result.data.booked) setNotice(t(`تنبيه: في هذا اليوم ${result.data.booked} موعد محجوز لم يُلغَ. تواصل مع أصحابها أو انقلها من الجدول.`, `Note: ${result.data.booked} booked appointments that day were not cancelled. Contact the patients or move them.`));
    setAwayDate("");
    await load();
  }

  async function saveSettings(payload: { bookingDays?: number; enabled?: boolean }) {
    setError("");
    const result = await clinicApi("/api/clinic/settings", "PUT", payload);
    if (!result.ok) return setError(result.error);
    setNotice(t("تم حفظ إعدادات العيادة", "Clinic settings saved"));
    clinicSettingsChanged();
  }

  const setPeriod = (index: number, patch: Partial<Period>) => setDraft((current) => (current ? { ...current, periods: current.periods.map((period, at) => (at === index ? { ...period, ...patch } : period)) } : current));

  return (
    <div className={styles.stack}>
      <div className={styles.head}>
        <p className={styles.muted}>{t("من دوام كل طبيب ومدة الموعد تتولّد الأوقات المتاحة للحجز.", "Free times follow from each doctor's hours and appointment length.")}</p>
        <button type="button" className="btn primary" onClick={() => { setError(""); setDraft({ ...NEW }); }}>{t("إضافة طبيب", "Add a doctor")}</button>
      </div>
      {error && !draft && !away ? <p role="alert" className={styles.error}>{error}</p> : null}
      {notice && !away ? <p role="status" className={styles.muted}>{notice}</p> : null}
      <div className={styles.cards}>
        {doctors?.map((doctor) => (
          <article className={styles.card} key={doctor.id} aria-label={doctor.name}>
            <h3>{doctor.name}</h3>
            <p className={styles.muted}>{doctor.specialty}{doctor.active ? "" : ` · ${t("الحجز متوقف", "Booking off")}`}</p>
            {doctor.branchName ? <div className={styles.row}><span>{t("الفرع", "Branch")}</span><b>{doctor.branchName}</b></div> : null}
            <div className={styles.row}><span>{t("أيام العمل", "Days")}</span><b>{doctor.workDays.map((day) => days[day]).join(language === "en" ? ", " : "، ")}</b></div>
            <div className={styles.row}><span>{t("الدوام", "Hours")}</span><b>{doctor.periods.map((period) => `${clockLabel(period.start, language)} – ${clockLabel(period.end, language)}`).join(" · ")}</b></div>
            <div className={styles.row}><span>{t("مدة الموعد", "Length")}</span><b>{doctor.slotMinutes} {t("دقيقة", "min")}</b></div>
            {doctor.timeOff.length ? <div className={styles.row}><span>{t("إجازات قادمة", "Days away")}</span><b>{doctor.timeOff.length}</b></div> : null}
            <div className={styles.actions}>
              <button type="button" className="btn" onClick={() => { setError(""); setDraft({ ...doctor, periods: [doctor.periods[0] ?? { start: "", end: "" }, doctor.periods[1] ?? { start: "", end: "" }] }); }}>{t("تعديل", "Edit")}</button>
              <button type="button" className="btn" onClick={() => { setError(""); setNotice(""); setAwayDate(""); setAway(doctor); }}>{t("إجازة", "Days away")}</button>
              <button type="button" className="btn" onClick={() => void remove(doctor)}>{t("حذف", "Delete")}</button>
            </div>
          </article>
        ))}
      </div>
      {doctors && !doctors.length ? <div className={`${styles.card} ${styles.empty}`}>{t("لا يوجد أطباء بعد.", "No doctors yet.")}</div> : null}

      <VisitReminderCard clinic />

      {clinic.owner ? (
        <section className={`${styles.card} ${styles.stack}`}>
          <div className={styles.head}>
            <h3>{t("حجز المراجع من المحادثة", "Patient self-booking")}</h3>
            <div style={{ display: "flex", gap: 8, alignItems: "center", whiteSpace: "nowrap" }}>
              <span>{t("يحجز لمدة", "Bookable up to")}</span>
              <CustomSelect ariaLabel={t("مدة الحجز المسبق", "Booking window")} value={String(clinic.bookingDays)} onChange={(value) => void saveSettings({ bookingDays: Number(value) })} options={[...new Set([7, 14, 30, 60, clinic.bookingDays])].sort((a, b) => a - b).map((value) => ({ value: String(value), label: t(`${value} يومًا قادمة`, `${value} days ahead`) }))} />
            </div>
          </div>
          <p className={styles.muted}>{t("ليحجز المراجع بنفسه: افتح «الرد الآلي» وأضف خطوة «حجز موعد» أو اربطها بخيار في القائمة.", "To let patients book: open Auto reply and add the “Book an appointment” step, or link it from a menu option.")}</p>
          {clinic.canSwitch ? <div className={styles.actions}>
            <button type="button" className="btn" onClick={async () => { if (await confirmDialog(t("إيقاف نظام العيادة؟ تبقى البيانات محفوظة وتعود عند التفعيل.", "Switch the clinic off? Its data is kept and returns when switched on."))) await saveSettings({ enabled: false }); }}>{t("إيقاف نظام العيادة", "Switch the clinic off")}</button>
          </div> : null}
        </section>
      ) : null}

      {draft ? (
        <ClinicModal title={draft.id ? t("تعديل طبيب", "Edit doctor") : t("إضافة طبيب", "Add a doctor")} onClose={() => setDraft(null)} footer={<>
          <button type="button" className="btn" onClick={() => setDraft(null)}>{t("إلغاء", "Cancel")}</button>
          <button type="button" className="btn primary" onClick={() => void save()}>{t("حفظ", "Save")}</button>
        </>}>
          <label className={styles.label}>{t("اسم الطبيب", "Doctor name")}<input className={styles.field} autoFocus value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label className={styles.label}>{t("التخصص أو العيادة", "Specialty")}<input className={styles.field} maxLength={24} value={draft.specialty} placeholder={t("مثال: أسنان", "e.g. Dental")} onChange={(event) => setDraft({ ...draft, specialty: event.target.value })} /></label>
          <div className={styles.label}>{t("الفرع (اختياري)", "Branch (optional)")}
            <div className={styles.actions}>
              {branches.length || draft.branchName ? (
                <div style={{ flex: 1, minWidth: 180 }}>
                  {/* A branch typed before the clinic had its own list stays selectable. */}
                  <CustomSelect ariaLabel={t("الفرع", "Branch")} value={draft.branchName} onChange={(branchName) => setDraft({ ...draft, branchName })} options={[{ value: "", label: t("بدون فرع", "No branch") }, ...[...new Set([...branches.map((branch) => branch.name), ...(draft.branchName ? [draft.branchName] : [])])].map((name) => ({ value: name, label: name }))]} />
                </div>
              ) : null}
              <button type="button" className="btn" onClick={() => setAddingBranch(true)}>{t("＋ إضافة فرع", "＋ Add branch")}</button>
            </div>
          </div>
          <div className={styles.label}>{t("أيام العمل", "Working days")}
            <div className={styles.chips} style={{ justifyContent: "flex-start" }} role="group" aria-label={t("أيام العمل", "Working days")}>
              {days.map((name, index) => <button key={name} type="button" className={styles.chip} aria-pressed={draft.workDays.includes(index)} onClick={() => setDraft({ ...draft, workDays: draft.workDays.includes(index) ? draft.workDays.filter((day) => day !== index) : [...draft.workDays, index] })}>{name}</button>)}
            </div>
          </div>
          {draft.periods.map((period, index) => (
            <div className={styles.two} key={index}>
              <label className={styles.label}>{index === 0 ? t("بداية الدوام", "Starts") : t("بداية الفترة الثانية (اختياري)", "Second shift starts (optional)")}<input type="time" className={styles.field} value={period.start} onChange={(event) => setPeriod(index, { start: event.target.value })} /></label>
              <label className={styles.label}>{index === 0 ? t("نهاية الدوام", "Ends") : t("نهاية الفترة الثانية", "Second shift ends")}<input type="time" className={styles.field} value={period.end} onChange={(event) => setPeriod(index, { end: event.target.value })} /></label>
            </div>
          ))}
          <div className={styles.label}>{t("مدة الموعد", "Appointment length")}<CustomSelect ariaLabel={t("مدة الموعد", "Appointment length")} value={String(draft.slotMinutes)} onChange={(value) => setDraft({ ...draft, slotMinutes: Number(value) })} options={SLOTS.map((value) => ({ value: String(value), label: t(`${value} دقيقة`, `${value} minutes`) }))} /></div>
          <label style={{ display: "flex", gap: 10, alignItems: "center" }}><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /> {t("يستقبل حجوزات", "Takes bookings")}</label>
          {draft.id ? <p className={styles.muted}>{t("تغيير الدوام لا يغيّر المواعيد المحجوزة سابقًا.", "Changing hours does not move existing appointments.")}</p> : null}
          {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        </ClinicModal>
      ) : null}

      {/* Opened over the doctor's window; the new branch is chosen for the doctor being edited. */}
      {draft && addingBranch ? <ClinicBranchForm branch={NEW_BRANCH} onClose={() => setAddingBranch(false)} onSaved={(saved) => { setAddingBranch(false); setBranches((current) => [...current, saved]); setDraft((current) => (current ? { ...current, branchName: saved.name } : current)); }} /> : null}

      {away ? (
        <ClinicModal title={t(`إجازة ${away.name}`, `${away.name}: days away`)} onClose={() => { setAway(null); setNotice(""); }}>
          <div className={styles.two}>
            <label className={styles.label}>{t("يوم الإجازة", "Day away")}<input type="date" className={styles.field} min={riyadhToday()} value={awayDate} onChange={(event) => setAwayDate(event.target.value)} /></label>
            <button type="button" className="btn primary" style={{ alignSelf: "end" }} disabled={!awayDate} onClick={() => void setOff(away, awayDate, true)}>{t("إضافة", "Add")}</button>
          </div>
          <div className={styles.list}>
            {away.timeOff.map((date) => (
              <div className={styles.row} key={date}><b>{weekdayName(date, language)} {monthDay(date, language)}</b><button type="button" className="btn" onClick={() => void setOff(away, date, false)}>{t("إلغاء الإجازة", "Remove")}</button></div>
            ))}
            {!away.timeOff.length ? <p className={styles.muted}>{t("لا إجازات قادمة.", "No days away ahead.")}</p> : null}
          </div>
          {notice ? <p role="status" className={styles.muted}>{notice}</p> : null}
          {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        </ClinicModal>
      ) : null}
    </div>
  );
}
