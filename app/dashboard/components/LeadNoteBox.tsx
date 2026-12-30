"use client";

import { useState } from "react";
import { useLanguage } from "../i18n";

export type LeadNoteEntry = { id: string; kind: "note"; at: string; text: string; actor: string };

/** A box to write a private note about a customer. Used on the CRM panel and, right after a stage change, inside the conversation. */
export default function LeadNoteBox({ conversationId, title, onSaved, onSkip, autoFocus }: { conversationId: string; title: string; onSaved: (entry: LeadNoteEntry) => void; onSkip?: () => void; autoFocus?: boolean }) {
  const { t } = useLanguage();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving || !text.trim()) return;
    setSaving(true);
    setError("");
    const response = await fetch(`/api/crm/leads/${encodeURIComponent(conversationId)}/note`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { ok?: boolean; error?: string; data?: LeadNoteEntry } | null;
    setSaving(false);
    // The text stays in the box when saving failed, so nothing written is lost.
    if (!body?.ok || !body.data) {
      setError(body?.error || t("تعذر حفظ الملاحظة", "Couldn't save the note"));
      return;
    }
    setText("");
    onSaved(body.data);
  }

  return (
    <span style={{ display: "grid", gap: 10 }}>
      <label style={{ display: "grid", gap: 6 }}>
        <b>{title}</b>
        <textarea rows={2} maxLength={2000} autoFocus={autoFocus} value={text} onChange={(event) => setText(event.target.value)} placeholder={t("اكتب ملاحظة عن العميل، يشوفها فريقك فقط", "Write a note about the customer; only your team sees it")} style={{ width: "100%", padding: "10px 12px", border: "1px solid var(--line, #dfe7e5)", borderRadius: 8, background: "var(--surface, #fff)", color: "inherit", font: "inherit", fontWeight: 400, resize: "vertical" }} />
      </label>
      {error ? <small role="alert" style={{ color: "#b42318" }}>{error}</small> : null}
      <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn primary" disabled={saving || !text.trim()} onClick={() => void save()}>{saving ? t("جاري الحفظ...", "Saving...") : t("حفظ الملاحظة", "Save note")}</button>
        {onSkip ? <button type="button" className="btn soft" disabled={saving} onClick={onSkip}>{t("بدون ملاحظة", "No note")}</button> : null}
      </span>
    </span>
  );
}
