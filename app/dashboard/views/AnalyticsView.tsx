"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { analysisProblem, SENTIMENT_LABELS, type Sentiment, type TopicAnalytics, type TopicGroup, type TopicHealth } from "../../../lib/analysis-types";
import { formatDateTime } from "../../../lib/time";
import PageHeader from "../components/PageHeader";
import { getChannelName } from "../../channel-names";
import { useLanguage } from "../i18n";

const PERIODS = [7, 30, 90] as const;
/** Conversations one press may analyze; each one is a request of the AI allowance. */
const RUN_LIMIT = 40;

const GROUPS: Array<{ health: TopicHealth; ar: string; en: string; hintAr: string; hintEn: string }> = [
  { health: "attention", ar: "تحتاج انتباهك", en: "Needs your attention", hintAr: "أغلب العملاء منزعجون: الأكثر ضررًا بتجربة العميل.", hintEn: "Most customers are upset: the biggest harm to their experience." },
  { health: "watch", ar: "راقبها", en: "Watch", hintAr: "المشاعر محايدة أو متباينة داخل الموضوع.", hintEn: "Feelings are neutral or mixed." },
  { health: "good", ar: "حالتها مستقرة", en: "Doing well", hintAr: "أغلب العملاء راضون.", hintEn: "Most customers are satisfied." }
];

export default function AnalyticsView({ onOpenConversation }: { onOpenConversation: (conversationId: string) => void }) {
  const { t, language } = useLanguage();
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [data, setData] = useState<TopicAnalytics | null>(null);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState("");
  const [openTopic, setOpenTopic] = useState("");
  const stop = useRef(false);
  const requested = useRef(days);

  const load = useCallback(async (period: number) => {
    const response = await fetch(`/api/analytics/topics?days=${period}`).catch(() => null);
    const result = await response?.json().catch(() => null) as { ok?: boolean; data?: TopicAnalytics; error?: string } | null;
    if (requested.current !== period) return;
    if (response?.ok && result?.data) { setData(result.data); setError(""); }
    else setError(result?.error || t("تعذر تحميل التحليلات.", "Couldn't load the analytics."));
  }, [t]);

  useEffect(() => {
    requested.current = days;
    setData(null);
    setNotice("");
    void load(days);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);
  useEffect(() => () => { stop.current = true; }, []);

  async function analyze() {
    if (!data) return;
    stop.current = false;
    const total = Math.min(data.pending, RUN_LIMIT);
    let done = 0;
    const failed: string[] = [];
    setNotice("");
    setProgress({ done, total });
    while (!stop.current && done + failed.length < total) {
      const response = await fetch("/api/analytics/topics", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ days, skip: failed }) }).catch(() => null);
      const result = await response?.json().catch(() => null) as { ok?: boolean; data?: { done: number; failed: string[]; stopped: string; remaining: number }; error?: string } | null;
      if (!response?.ok || !result?.data) { setNotice(result?.error || t("توقف التحليل. حاول مرة أخرى.", "The analysis stopped. Try again.")); break; }
      done += result.data.done;
      failed.push(...result.data.failed);
      setProgress({ done: done + failed.length, total });
      await load(days);
      if (result.data.stopped) { setNotice(analysisProblem(result.data.stopped)[language === "en" ? "en" : "ar"]); break; }
      if (!result.data.remaining || (!result.data.done && !result.data.failed.length)) break;
    }
    if (failed.length) setNotice((current) => current || t(`تعذر تحليل ${failed.length} محادثة.`, `${failed.length} conversations couldn't be analyzed.`));
    setProgress(null);
  }

  const percent = (key: Sentiment) => (data?.analyzed ? Math.round((data.sentiments[key] / data.analyzed) * 100) : 0);
  const selected = data?.topics.find((topic) => topic.name === openTopic) ?? null;

  return (
    <section className="page-stack analytics-page">
      <PageHeader
        variant="reports"
        eyebrow={t("للمالك والمشرف", "Owner and supervisors")}
        title={t("تحليلات المحادثات", "Conversation analytics")}
        description={<p>{t("الذكاء الاصطناعي يلخّص كل محادثة ويصنّفها حسب موضوعها، ويوضح لك أي المواضيع يحتاج تدخلك.", "AI summarizes each conversation, files it under a topic and shows which topics need you.")}</p>}
        actions={<div className="an-periods" role="group" aria-label={t("الفترة", "Period")}>{PERIODS.map((value) => <button key={value} type="button" className={days === value ? "on" : ""} aria-pressed={days === value} disabled={Boolean(progress)} onClick={() => setDays(value)}>{t(`${value} يوم`, `${value} days`)}</button>)}</div>}
      />
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {!data && !error ? <p className="muted-copy">{t("جارٍ التحميل…", "Loading…")}</p> : null}
      {data ? (
        <>
          <div className="an-stats">
            <div><span>{t("محادثات الفترة", "Conversations")}</span><b>{data.total}</b></div>
            <div><span>{t("تم تحليلها", "Analyzed")}</span><b>{data.analyzed}</b></div>
            <div className="positive"><span>{t("راضون", "Satisfied")}</span><b>{percent("positive")}%</b></div>
            <div className="neutral"><span>{t("محايدون", "Neutral")}</span><b>{percent("neutral")}%</b></div>
            <div className="negative"><span>{t("منزعجون", "Upset")}</span><b>{percent("negative")}%</b></div>
          </div>

          <div className="an-run">
            <div>
              <b>{progress ? t(`جارٍ التحليل… ${progress.done} من ${progress.total}`, `Analyzing… ${progress.done} of ${progress.total}`) : data.pending ? t(`${data.pending} محادثة جديدة أو متغيرة لم تُحلّل`, `${data.pending} new or changed conversations to analyze`) : t("كل محادثات الفترة محللة", "Everything in this period is analyzed")}</b>
              <small>{data.available
                ? t(`كل محادثة تُحسب طلبًا واحدًا من رصيد الذكاء، وبحد أقصى ${RUN_LIMIT} في المرة.`, `Each conversation uses one AI request, up to ${RUN_LIMIT} at a time.`)
                : analysisProblem("disabled")[language === "en" ? "en" : "ar"]}</small>
              {progress ? <progress value={progress.done} max={progress.total} aria-label={t("تقدم التحليل", "Analysis progress")} /> : null}
            </div>
            {progress
              ? <button className="btn soft" type="button" onClick={() => { stop.current = true; }}>{t("إيقاف", "Stop")}</button>
              : !data.pending ? null : <button className="btn primary" type="button" disabled={!data.available} onClick={() => void analyze()}>✨ {t(`حلّل ${Math.min(data.pending, RUN_LIMIT)} محادثة`, `Analyze ${Math.min(data.pending, RUN_LIMIT)}`)}</button>}
          </div>
          {notice ? <p className="an-notice" role="status">{notice}</p> : null}

          {data.topics.length ? GROUPS.map((group) => {
            const topics = data.topics.filter((topic) => topic.health === group.health);
            const count = topics.reduce((sum, topic) => sum + topic.conversations.length, 0);
            return (
              <section key={group.health} className={`an-group ${group.health}`} aria-label={t(group.ar, group.en)}>
                <header><h2>{t(group.ar, group.en)}</h2><span>{t(`المواضيع: ${topics.length} · المحادثات: ${count}`, `${topics.length} topics · ${count} conversations`)}</span></header>
                <p>{t(group.hintAr, group.hintEn)}</p>
                {topics.length
                  ? <div className="an-chips">{topics.map((topic) => <button key={topic.name} type="button" onClick={() => setOpenTopic(topic.name)}><span>{topic.name}</span><em>{topic.conversations.length}</em></button>)}</div>
                  : <small>{t("لا توجد مواضيع هنا.", "No topics here.")}</small>}
              </section>
            );
          }) : <div className="an-empty"><h3>{t("لا توجد محادثات محللة بعد", "Nothing analyzed yet")}</h3><p>{t("اضغط زر التحليل وستظهر المواضيع مقسّمة حسب حالتها.", "Press analyze and the topics appear, grouped by how they are doing.")}</p></div>}
        </>
      ) : null}
      {selected ? <TopicPanel topic={selected} onClose={() => setOpenTopic("")} onOpenConversation={onOpenConversation} /> : null}
    </section>
  );

}

/** The conversations of one topic, each with its summary and a way into the inbox. */
function TopicPanel({ topic, onClose, onOpenConversation: open }: { topic: TopicGroup; onClose: () => void; onOpenConversation: (id: string) => void }) {
  const { t, language } = useLanguage();
  return createPortal(
    <div className="an-drawer" role="dialog" aria-modal="true" aria-label={topic.name} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <aside>
        <header>
          <div><h2>{topic.name}</h2><span>{t(`المحادثات: ${topic.conversations.length}`, `${topic.conversations.length} conversations`)}</span></div>
          <button type="button" autoFocus aria-label={t("إغلاق", "Close")} onClick={onClose}>×</button>
        </header>
        <ul>
          {topic.conversations.map((item) => (
            <li key={item.id}>
              <div className="an-item-head">
                <b dir="auto">{item.customer}</b>
                <em className={item.sentiment}>{SENTIMENT_LABELS[item.sentiment][language === "en" ? "en" : "ar"]}</em>
              </div>
              <small>{getChannelName(item.channel as Parameters<typeof getChannelName>[0], language)} · {item.assignee} · {item.lastMessageAt ? formatDateTime(item.lastMessageAt) : ""}</small>
              <p>{item.summary}</p>
              {item.stale ? <small className="an-stale">{t("وصلت رسائل بعد هذا الملخص.", "New messages arrived after this summary.")}</small> : null}
              <button className="btn soft" type="button" onClick={() => open(item.id)}>{t("افتح في الوارد", "Open in inbox")}</button>
            </li>
          ))}
        </ul>
      </aside>
    </div>,
    document.body
  );
}
