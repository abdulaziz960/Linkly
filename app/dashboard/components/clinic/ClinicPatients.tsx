"use client";

import { useCallback, useEffect, useState } from "react";
import CustomSelect from "../../../components/CustomSelect";
import { confirmDialog } from "../../../../lib/ui-dialogs";
import { useLanguage } from "../../i18n";
import { useClinic } from "../../hooks/use-clinic";
import ClinicModal from "./ClinicModal";
import { clinicApi, monthDay, riyadhToday } from "./api";
import styles from "./clinic.module.css";

type Summary = { id: string; name: string; phone: string; updatedAt: string };
type Medical = { birthDate: string; gender: string; bloodType: string; allergies: string; chronic: string; medications: string; notes: string };
type PatientFile = Summary & { medical: Medical; notes: Array<{ id: string; visitDate: string; doctorName: string; note: string; author: string; createdAt: string }>; access: Array<{ name: string; action: string; at: string }> };
type Staff = { allowed: string[]; employees: Array<{ id: string; name: string; role: string }> };

const EMPTY: Medical = { birthDate: "", gender: "", bloodType: "", allergies: "", chronic: "", medications: "", notes: "" };
const BLOOD = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const ACTIONS: Record<string, [string, string]> = { view: ["فتح الملف", "Opened"], create: ["أنشأ الملف", "Created"], update: ["عدّل الملف", "Edited"], note: ["أضاف ملاحظة", "Added a note"], delete: ["حذف الملف", "Deleted"] };

/** Patient files: basic medical details and a note per visit. Opening and changing a file is logged. */
export default function ClinicPatients() {
  const { t, language } = useLanguage();
  const clinic = useClinic();
  const [query, setQuery] = useState("");
  const [patients, setPatients] = useState<Summary[] | null>(null);
  const [staff, setStaff] = useState<Staff | null>(null);
  const [file, setFile] = useState<PatientFile | null>(null);
  const [draft, setDraft] = useState<{ id: string; name: string; phone: string; medical: Medical } | null>(null);
  const [note, setNote] = useState({ visitDate: riyadhToday(), doctorName: "", note: "" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (search: string) => {
    const result = await clinicApi<{ patients: Summary[]; staff: Staff | null }>(`/api/clinic/patients?q=${encodeURIComponent(search)}`);
    if (!result.ok) return setError(result.error);
    setPatients(result.data.patients);
    setStaff(result.data.staff);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(query), query ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [query, load]);

  async function openFile(id: string) {
    setError("");
    setNotice("");
    const result = await clinicApi<{ patient: PatientFile }>(`/api/clinic/patients/${id}`);
    if (!result.ok) return setError(result.error);
    setFile(result.data.patient);
    setDraft(null);
  }

  async function save() {
    if (!draft) return;
    setError("");
    const result = await clinicApi<{ id: string }>(draft.id ? `/api/clinic/patients/${draft.id}` : "/api/clinic/patients", draft.id ? "PUT" : "POST", { name: draft.name, phone: draft.phone, medical: draft.medical });
    if (!result.ok) return setError(result.error);
    await load(query);
    await openFile(result.data.id);
    setNotice(t("تم حفظ الملف", "File saved"));
  }

  async function addNote() {
    if (!file) return;
    setError("");
    const result = await clinicApi(`/api/clinic/patients/${file.id}`, "POST", note);
    if (!result.ok) return setError(result.error);
    setNote({ visitDate: riyadhToday(), doctorName: note.doctorName, note: "" });
    await openFile(file.id);
  }

  async function remove() {
    if (!file || !(await confirmDialog(t(`حذف ملف ${file.name} وكل ملاحظاته نهائيًا؟ لا يمكن التراجع.`, `Delete ${file.name}'s file and all notes? This cannot be undone.`)))) return;
    const result = await clinicApi(`/api/clinic/patients/${file.id}`, "DELETE", {});
    if (!result.ok) return setError(result.error);
    setFile(null);
    await load(query);
  }

  async function toggleStaff(id: string) {
    if (!staff) return;
    const employeeIds = staff.allowed.includes(id) ? staff.allowed.filter((item) => item !== id) : [...staff.allowed, id];
    const result = await clinicApi<{ allowed: string[] }>("/api/clinic/patients", "PUT", { employeeIds });
    if (!result.ok) return setError(result.error);
    setStaff({ ...staff, allowed: result.data.allowed });
  }

  const close = () => { setFile(null); setDraft(null); setError(""); setNotice(""); };
  const set = (patch: Partial<Medical>) => setDraft((current) => (current ? { ...current, medical: { ...current.medical, ...patch } } : current));
  const area = (key: "allergies" | "chronic" | "medications" | "notes", label: string) => (
    <label className={styles.label}>{label}<textarea className={styles.field} value={draft?.medical[key] ?? ""} onChange={(event) => set({ [key]: event.target.value })} /></label>
  );
  const details: Array<[string, string]> = file ? [
    [t("تاريخ الميلاد", "Birth date"), file.medical.birthDate], [t("الجنس", "Gender"), file.medical.gender], [t("فصيلة الدم", "Blood type"), file.medical.bloodType],
    [t("الحساسية", "Allergies"), file.medical.allergies], [t("أمراض مزمنة", "Chronic conditions"), file.medical.chronic], [t("أدوية حالية", "Current medications"), file.medical.medications], [t("ملاحظات عامة", "General notes"), file.medical.notes]
  ] : [];

  return (
    <div className={styles.stack}>
      <div className={styles.head}>
        <input className={styles.field} style={{ maxWidth: 360 }} aria-label={t("بحث في الملفات", "Search files")} placeholder={t("ابحث بالاسم أو الجوال", "Search by name or phone")} value={query} onChange={(event) => setQuery(event.target.value)} />
        <button type="button" className="btn primary" onClick={() => { setError(""); setFile(null); setDraft({ id: "", name: "", phone: "", medical: { ...EMPTY } }); }}>{t("ملف جديد", "New file")}</button>
      </div>
      <p className={styles.muted}>{t("البيانات الطبية مشفّرة، ولا تُرسل للذكاء الاصطناعي ولا للأنظمة الخارجية، وكل فتح للملف أو تعديل يُسجَّل.", "Medical details are encrypted, never sent to the AI or outside systems, and every opening or change is logged.")}</p>
      {error && !file && !draft ? <p role="alert" className={styles.error}>{error}</p> : null}
      <div className={styles.list}>
        {patients?.map((patient) => (
          <button type="button" key={patient.id} className={`${styles.card} ${styles.item}`} onClick={() => void openFile(patient.id)}>
            <b>{patient.name}</b><bdi dir="ltr">{patient.phone}</bdi>
          </button>
        ))}
        {patients && !patients.length ? <div className={`${styles.card} ${styles.empty}`}>{query ? t("لا نتائج.", "No results.") : t("لا توجد ملفات بعد.", "No files yet.")}</div> : null}
      </div>

      {clinic.owner && staff ? (
        <section className={`${styles.card} ${styles.stack}`}>
          <h3 style={{ margin: 0, fontSize: 15 }}>{t("من يفتح الملفات الطبية غيرك؟", "Who besides you may open medical files?")}</h3>
          {staff.employees.length ? (
            <div className={styles.chips} style={{ justifyContent: "flex-start" }} role="group" aria-label={t("المصرح لهم", "Allowed staff")}>
              {staff.employees.map((employee) => <button key={employee.id} type="button" className={styles.chip} aria-pressed={staff.allowed.includes(employee.id)} onClick={() => void toggleStaff(employee.id)}>{employee.name}</button>)}
            </div>
          ) : <p className={styles.muted}>{t("لا يوجد موظفون بعد.", "No employees yet.")}</p>}
        </section>
      ) : null}

      {draft ? (
        <ClinicModal title={draft.id ? t("تعديل الملف", "Edit file") : t("ملف مراجع جديد", "New patient file")} onClose={close} footer={<>
          <button type="button" className="btn" onClick={() => (draft.id ? setDraft(null) : close())}>{t("إلغاء", "Cancel")}</button>
          <button type="button" className="btn primary" onClick={() => void save()}>{t("حفظ", "Save")}</button>
        </>}>
          <div className={styles.two}>
            <label className={styles.label}>{t("اسم المراجع", "Patient name")}<input className={styles.field} autoFocus value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <label className={styles.label}>{t("الجوال", "Phone")}<input className={styles.field} dir="ltr" inputMode="tel" value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} /></label>
          </div>
          <div className={styles.two}>
            <label className={styles.label}>{t("تاريخ الميلاد", "Birth date")}<input type="date" className={styles.field} max={riyadhToday()} value={draft.medical.birthDate} onChange={(event) => set({ birthDate: event.target.value })} /></label>
            <div className={styles.label}>{t("الجنس", "Gender")}<CustomSelect ariaLabel={t("الجنس", "Gender")} value={draft.medical.gender} onChange={(gender) => set({ gender })} options={[{ value: "", label: "—" }, { value: "ذكر", label: t("ذكر", "Male") }, { value: "أنثى", label: t("أنثى", "Female") }]} /></div>
            <div className={styles.label}>{t("فصيلة الدم", "Blood type")}<CustomSelect ariaLabel={t("فصيلة الدم", "Blood type")} value={draft.medical.bloodType} onChange={(bloodType) => set({ bloodType })} options={[{ value: "", label: "—" }, ...BLOOD.map((value) => ({ value, label: value }))]} /></div>
          </div>
          {area("allergies", t("الحساسية", "Allergies"))}
          {area("chronic", t("أمراض مزمنة", "Chronic conditions"))}
          {area("medications", t("أدوية حالية", "Current medications"))}
          {area("notes", t("ملاحظات عامة", "General notes"))}
          {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        </ClinicModal>
      ) : file ? (
        <ClinicModal title={file.name} onClose={close} footer={<>
          {clinic.owner ? <button type="button" className="btn" onClick={() => void remove()}>{t("حذف الملف", "Delete file")}</button> : null}
          <button type="button" className="btn primary" onClick={() => { setError(""); setDraft({ id: file.id, name: file.name, phone: file.phone, medical: file.medical }); }}>{t("تعديل البيانات", "Edit details")}</button>
        </>}>
          {notice ? <p role="status" className={styles.muted}>{notice}</p> : null}
          <div>
            {file.phone ? <div className={styles.row}><span>{t("الجوال", "Phone")}</span><bdi dir="ltr">{file.phone}</bdi></div> : null}
            {details.filter(([, value]) => value).map(([name, value]) => <div className={styles.row} key={name}><span>{name}</span><b style={{ whiteSpace: "pre-wrap" }}>{value}</b></div>)}
          </div>
          <h3 style={{ margin: 0, fontSize: 15 }}>{t("ملاحظات الزيارات", "Visit notes")}</h3>
          <div className={styles.two}>
            <label className={styles.label}>{t("تاريخ الزيارة", "Visit date")}<input type="date" className={styles.field} max={riyadhToday()} value={note.visitDate} onChange={(event) => setNote({ ...note, visitDate: event.target.value })} /></label>
            <label className={styles.label}>{t("الطبيب", "Doctor")}<input className={styles.field} value={note.doctorName} onChange={(event) => setNote({ ...note, doctorName: event.target.value })} /></label>
          </div>
          <label className={styles.label}>{t("الملاحظة", "Note")}<textarea className={styles.field} value={note.note} onChange={(event) => setNote({ ...note, note: event.target.value })} /></label>
          <button type="button" className="btn" disabled={!note.note.trim()} onClick={() => void addNote()}>{t("إضافة الملاحظة", "Add note")}</button>
          <p className={styles.muted}>{t("الملاحظة بعد إضافتها لا تُعدَّل.", "A note cannot be edited once added.")}</p>
          {file.notes.map((item) => (
            <div className={styles.note} key={item.id}>
              <small className={styles.muted}>{monthDay(item.visitDate, language)}{item.doctorName ? ` · ${item.doctorName}` : ""} · {t("كتبها", "by")} {item.author}</small>
              <div>{item.note}</div>
            </div>
          ))}
          {file.access.length ? (
            <details>
              <summary>{t("سجل الاطلاع", "Access log")}</summary>
              {file.access.map((entry, index) => <div className={styles.row} key={`${entry.at}-${index}`}><span>{entry.name} · {ACTIONS[entry.action]?.[language === "en" ? 1 : 0] ?? entry.action}</span><bdi dir="ltr">{new Date(entry.at).toLocaleString("en-GB", { timeZone: "Asia/Riyadh" })}</bdi></div>)}
            </details>
          ) : null}
          {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        </ClinicModal>
      ) : null}
    </div>
  );
}
