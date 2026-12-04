"use client";

import { useEffect, useState } from "react";
import { SENTIMENT_LABELS, type ConversationSummary } from "../../../lib/analysis-types";
import { useLanguage } from "../i18n";

type Loaded = { summary: ConversationSummary | null; available: boolean };

/**
 * The AI summary of the open conversation, above the composer (mounted afresh for each conversation). It is written only when asked (each time is one AI
 * request); a saved one is shown as soon as the conversation opens, and can be rewritten only once newer messages have arrived.
 */
export function ConversationSummaryCard({ conversationId, lastMessageId }: { conversationId: string; lastMessageId: string }) {
  const { t, language } = useLanguage();
  const [data, setData] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [folded, setFolded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/conversations/${conversationId}/summary`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((result: { data?: Loaded } | null) => { if (result?.data) setData(result.data); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [conversationId, lastMessageId]);

  async function summarize() {
    setBusy(true);
    setError("");
    const response = await fetch(`/api/conversations/${conversationId}/summary`, { method: "POST" }).catch(() => null);
    const result = await response?.json().catch(() => null) as { data?: { summary: ConversationSummary }; error?: string } | null;
    if (response?.ok && result?.data) { setData({ summary: result.data.summary, available: true }); setFolded(false); }
    else setError(result?.error || t("تعذر التلخيص الآن. حاول مرة أخرى.", "Couldn't summarize right now. Try again."));
    setBusy(false);
  }

  if (!data || (!data.summary && !data.available)) return null;
  const summary = data.summary;
  if (!summary) {
    return (
      <div className="ai-summary empty">
        <button type="button" disabled={busy} onClick={() => void summarize()}>✨ {busy ? t("جارٍ التلخيص…", "Summarizing…") : t("لخّص المحادثة", "Summarize conversation")}</button>
        {error ? <small role="alert">{error}</small> : null}
      </div>
    );
  }
  return (
    <div className="ai-summary" role="region" aria-label={t("ملخص المحادثة", "Conversation summary")}>
      <header>
        <button type="button" className="ai-summary-title" aria-expanded={!folded} onClick={() => setFolded((value) => !value)}>✨ {t("ملخص المحادثة", "Conversation summary")} <span aria-hidden="true">{folded ? "▾" : "▴"}</span></button>
        <div>
          <em className="topic">{summary.topic}</em>
          <em className={summary.sentiment}>{SENTIMENT_LABELS[summary.sentiment][language === "en" ? "en" : "ar"]}</em>
          {data.available && summary.stale ? <button type="button" className="ai-summary-refresh" disabled={busy} onClick={() => void summarize()}>{busy ? t("جارٍ…", "Working…") : t("تحديث: وصلت رسائل جديدة", "Update: new messages")}</button> : null}
        </div>
      </header>
      {folded ? null : <p>{summary.summary}</p>}
      {error ? <small role="alert">{error}</small> : null}
    </div>
  );
}
