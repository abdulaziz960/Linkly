"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { StorageAddon } from "../../../lib/storage-addon";

/** The extra storage the account rents: what it costs, and stopping it (or taking that back). */
export default function ExtraStorage({ addon, renewalAt, lang }: { addon: StorageAddon; renewalAt: string; lang: "ar" | "en" }) {
  const t = (ar: string, en: string) => (lang === "en" ? en : ar);
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function change(action: "cancel" | "resume") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/billing/storage", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) setError(payload?.error || t("تعذر تنفيذ الطلب", "The request failed"));
      else { setAsking(false); router.refresh(); }
    } catch {
      setError(t("تعذر الاتصال، حاولوا مرة أخرى", "Could not connect, try again"));
    }
    setBusy(false);
  }

  return (
    <section className="storage-card storage-addon" aria-labelledby="storage-addon-title">
      <h2 id="storage-addon-title">{t("مساحتكم الإضافية", "Your extra storage")}</h2>
      {addon.gb > 0 ? (
        <>
          <p>{t(`${addon.gb} جيجا · ${addon.monthlySar} ر.س شهريًا (قبل الضريبة) تُضاف إلى كل تجديد.`, `${addon.gb} GB · ${addon.monthlySar} SAR per month (before tax), added to every renewal.`)}</p>
          {asking ? (
            <div className="storage-confirm">
              <p>{t(`تبقى المساحة حتى ${renewalAt.slice(0, 10)} ثم تتوقف ولا تُحاسبون عليها. ملفاتكم لا تُحذف.`, `The space stays until ${renewalAt.slice(0, 10)}, then stops and is no longer charged. Your files are not deleted.`)}</p>
              <button type="button" data-danger disabled={busy} onClick={() => void change("cancel")}>{t("نعم، ألغوها", "Yes, cancel it")}</button>
              <button type="button" disabled={busy} onClick={() => setAsking(false)}>{t("رجوع", "Back")}</button>
            </div>
          ) : <button type="button" onClick={() => setAsking(true)}>{t("إلغاء المساحة الإضافية", "Cancel extra storage")}</button>}
        </>
      ) : null}
      {addon.endingGb > 0 ? (
        <>
          <p role="status">{t(`${addon.endingGb} جيجا ملغاة، تبقى لكم حتى ${addon.endingAt.slice(0, 10)}.`, `${addon.endingGb} GB cancelled, yours until ${addon.endingAt.slice(0, 10)}.`)}</p>
          {addon.endingAt === renewalAt ? <button type="button" disabled={busy} onClick={() => void change("resume")}>{t("تراجع عن الإلغاء", "Undo the cancellation")}</button> : null}
        </>
      ) : null}
      {error ? <p className="billing-error" role="alert">{error}</p> : null}
    </section>
  );
}
