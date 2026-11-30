"use client";

import { useCallback, useEffect, useState } from "react";
import { confirmDialog } from "../../../../lib/ui-dialogs";
import { useLanguage } from "../../i18n";
import ClinicBranchForm, { NEW_BRANCH, type Branch } from "./ClinicBranchForm";
import { clinicApi } from "./api";
import styles from "./clinic.module.css";

export default function ClinicBranches() {
  const { t } = useLanguage();
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [editing, setEditing] = useState<Branch | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const result = await clinicApi<{ branches: Branch[] }>("/api/clinic/branches");
    if (!result.ok) return setError(result.error);
    setBranches(result.data.branches);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function remove(branch: Branch) {
    if (!(await confirmDialog(t(`حذف فرع «${branch.name}»؟`, `Delete the branch “${branch.name}”?`)))) return;
    setError("");
    const result = await clinicApi("/api/clinic/branches", "DELETE", { id: branch.id });
    if (!result.ok) setError(result.error);
    await load();
  }

  return (
    <div className={styles.stack}>
      <div className={styles.head}>
        <p className={styles.muted}>{t("فروع العيادة منفصلة عن فروع الكتالوج. اربط كل طبيب بفرعه، وعند وجود أكثر من فرع يختار المراجع الفرع أولًا.", "The clinic's branches are separate from the catalog's. Give each doctor a branch; with more than one, the patient picks the branch first.")}</p>
        <button type="button" className="btn primary" onClick={() => { setError(""); setEditing(NEW_BRANCH); }}>{t("إضافة فرع", "Add branch")}</button>
      </div>
      {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      <div className={styles.cards}>
        {branches?.map((branch) => (
          <article className={styles.card} key={branch.id} aria-label={branch.name}>
            <h3>{branch.name}</h3>
            {branch.address ? <p className={styles.muted}>{branch.address}</p> : null}
            <div className={styles.row}><span>{t("الأطباء", "Doctors")}</span><b>{branch.doctors}</b></div>
            {branch.phone ? <div className={styles.row}><span>{t("الهاتف", "Phone")}</span><bdi dir="ltr">{branch.phone}</bdi></div> : null}
            {branch.mapUrl ? <div className={styles.row}><span>{t("الخريطة", "Map")}</span><a href={branch.mapUrl} target="_blank" rel="noreferrer">{t("فتح الموقع", "Open")}</a></div> : null}
            <div className={styles.actions}>
              <button type="button" className="btn" onClick={() => { setError(""); setEditing(branch); }}>{t("تعديل", "Edit")}</button>
              <button type="button" className="btn" onClick={() => void remove(branch)}>{t("حذف", "Delete")}</button>
            </div>
          </article>
        ))}
      </div>
      {branches && !branches.length ? <div className={`${styles.card} ${styles.empty}`}>{t("لا فروع بعد. إن كانت عيادتك في موقع واحد فلا يلزم إضافتها.", "No branches yet. A single-location clinic does not need any.")}</div> : null}
      {editing ? <ClinicBranchForm branch={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} /> : null}
    </div>
  );
}
