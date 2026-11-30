"use client";

import { useState } from "react";
import { useLanguage } from "../../i18n";
import ClinicModal from "./ClinicModal";
import { clinicApi } from "./api";
import styles from "./clinic.module.css";

export type Branch = { id: string; name: string; address: string; phone: string; mapUrl: string; doctors: number };
export const NEW_BRANCH: Branch = { id: "", name: "", address: "", phone: "", mapUrl: "", doctors: 0 };

/** Add or edit one branch of the clinic. Used by the branches tab and from the doctor's window. */
export default function ClinicBranchForm({ branch, onClose, onSaved }: { branch: Branch; onClose: () => void; onSaved: (saved: Branch) => void }) {
  const { t } = useLanguage();
  const [form, setForm] = useState(branch);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError("");
    const result = await clinicApi<{ branch: Branch }>("/api/clinic/branches", form.id ? "PUT" : "POST", form);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    onSaved(result.data.branch);
  }

  return (
    <ClinicModal title={branch.id ? t("تعديل فرع", "Edit branch") : t("إضافة فرع للعيادة", "Add a clinic branch")} onClose={onClose} footer={<>
      <button type="button" className="btn" onClick={onClose}>{t("إلغاء", "Cancel")}</button>
      <button type="button" className="btn primary" disabled={busy || !form.name.trim()} onClick={() => void save()}>{t("حفظ الفرع", "Save branch")}</button>
    </>}>
      <label className={styles.label}>{t("اسم الفرع", "Branch name")}<input className={styles.field} autoFocus maxLength={80} value={form.name} placeholder={t("مثال: فرع العليا", "e.g. Olaya branch")} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <label className={styles.label}>{t("العنوان (اختياري)", "Address (optional)")}<input className={styles.field} maxLength={200} value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></label>
      <label className={styles.label}>{t("رابط الموقع من خرائط Google (اختياري)", "Google Maps link (optional)")}<input className={styles.field} dir="ltr" placeholder="https://maps.app.goo.gl/..." value={form.mapUrl} onChange={(event) => setForm({ ...form, mapUrl: event.target.value })} /></label>
      <label className={styles.label}>{t("هاتف الفرع (اختياري)", "Phone (optional)")}<input className={styles.field} dir="ltr" inputMode="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
      <p className={styles.muted}>{t("العنوان ورابط الخريطة يُرسلان للمراجع بعد تأكيد حجزه.", "The address and map link are sent to the patient once the booking is confirmed.")}</p>
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    </ClinicModal>
  );
}
