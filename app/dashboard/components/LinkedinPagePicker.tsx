"use client";

import { useEffect, useState } from "react";
import { confirmDialog } from "../../../lib/ui-dialogs";
import { useLanguage } from "../i18n";

type Page = { id: string; name: string };

/** Chooses which Company Page is connected, for a member who administers several. Shows nothing before the LinkedIn sign-in. */
export default function LinkedinPagePicker({ connected, onSelected }: { connected: boolean; onSelected: () => void }) {
  const { t } = useLanguage();
  const [pages, setPages] = useState<Page[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/linkedin/pages", { cache: "no-store" })
      .then(async (response) => ({ ok: response.ok, payload: await response.json().catch(() => null) }))
      .then(({ ok, payload }) => {
        if (cancelled) return;
        if (!ok || !payload?.ok) {
          setError(payload?.error || "failed");
          return;
        }
        setPages(payload.data.pages);
        setSelectedId(payload.data.selectedId);
        setChoice(payload.data.selectedId);
      })
      .catch(() => { if (!cancelled) setError("failed"); });
    return () => { cancelled = true; };
  }, []);

  async function save() {
    if (connected && !(await confirmDialog(
      t("تغيير صفحة لينكد إن؟ ستُحذف من لنكلي تعليقات الصفحة الحالية وردودكم عليها، ولن يتغير شيء في لينكد إن.", "Change the LinkedIn Page? The current Page's comments and your replies are deleted from Linkly. Nothing changes on LinkedIn."),
      { cancelLabel: t("تراجع", "Cancel") }
    ))) return;
    setBusy(true);
    setError("");
    const response = await fetch("/api/linkedin/pages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageId: choice }) }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok || !payload?.ok) {
      setError(payload?.error || "failed");
      return;
    }
    setSelectedId(choice);
    onSelected();
  }

  const errorText = error === "failed" ? t("تعذر الاتصال بالخادم. حاول مجددًا.", "Could not reach the server. Try again.") : error;
  // One page that is already connected leaves nothing to choose.
  if (!errorText && (!pages.length || (pages.length === 1 && selectedId === pages[0].id))) return null;
  return (
    <div className="channel-bot-picker linkedin-page-picker">
      {pages.length ? (
        <>
          <label>
            <span>{t("صفحة لينكد إن المربوطة", "Connected LinkedIn Page")}</span>
            <select value={choice} disabled={busy} onChange={(event) => setChoice(event.target.value)}>
              <option value="" disabled>{t("اختر الصفحة", "Choose a Page")}</option>
              {pages.map((page) => <option key={page.id} value={page.id}>{page.name}</option>)}
            </select>
          </label>
          <button className="btn primary" type="button" disabled={busy || !choice || choice === selectedId} onClick={() => void save()}>
            {busy ? t("جارٍ الحفظ…", "Saving…") : t("اعتماد الصفحة", "Use this Page")}
          </button>
          <small>{t("تظهر هنا الصفحات التي تديرها بصلاحية مدير فقط.", "Only Pages you administer are listed here.")}</small>
        </>
      ) : null}
      {errorText ? <p className="form-error" role="alert">{errorText}</p> : null}
    </div>
  );
}
