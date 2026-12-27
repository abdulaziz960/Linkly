"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "../i18n";
import { stageDisplayLabel } from "../stage-labels";

type Level = "campaign" | "group" | "ad";
type Row = { key: string; platform: string; name: string; parent: string; leads: number; qualified: number; booked: number; sold: number };
type Data = { total: number; platforms: string[]; levels: Record<Level, { rows: Row[]; unnamed: number }> };

const PLATFORMS: Record<string, [string, string]> = { tiktok: ["تيك توك", "TikTok"], meta: ["ميتا", "Meta"], snapchat: ["سناب شات", "Snapchat"], google: ["قوقل", "Google"], unknown: ["غير معروف", "Unknown"] };
const RIYADH = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" });
const daysAgo = (days: number) => RIYADH.format(new Date(Date.now() - days * 86_400_000));
const SHORT = 10;

/** Which campaign, ad group or ad brought the most leads, and how many of them qualified, booked and bought. */
export default function LeadAdStats() {
  const { t, language } = useLanguage();
  const lang = language === "en" ? "en" : "ar";
  const [level, setLevel] = useState<Level>("campaign");
  const [platform, setPlatform] = useState("");
  const [from, setFrom] = useState(() => daysAgo(29));
  const [to, setTo] = useState(() => daysAgo(0));
  const [custom, setCustom] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/crm/ad-stats?${new URLSearchParams({ from, to, platform })}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { ok?: boolean; data?: Data }) => {
        if (cancelled) return;
        setFailed(!body.ok || !body.data);
        if (body.ok && body.data) setData(body.data);
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [from, to, platform]);

  const levels: Array<[Level, string]> = [["campaign", t("الحملات", "Campaigns")], ["group", t("المجموعات", "Ad groups")], ["ad", t("الإعلانات", "Ads")]];
  const ranges: Array<[string, string]> = [[daysAgo(6), t("7 أيام", "7 days")], [daysAgo(29), t("30 يوم", "30 days")], [daysAgo(89), t("90 يوم", "90 days")], ["", t("الكل", "All")]];
  const platformName = (id: string) => (PLATFORMS[id] ? t(...PLATFORMS[id]) : id);
  const current = data?.levels[level];
  const rows = current?.rows ?? [];
  const visible = showAll ? rows : rows.slice(0, SHORT);
  const most = Math.max(1, rows[0]?.leads ?? 1);
  // The ad platforms are always offered; "unknown" only when it has customers.
  const platforms = [...new Set(["tiktok", "meta", "snapchat", "google", ...(data?.platforms ?? [])])];
  const share = (count: number, leads: number) => (count ? <small>{Math.round((count / leads) * 100)}{t("٪", "%")}</small> : null);

  return (
    <section className="ls-card" aria-label={t("أفضل الإعلانات", "Top ads")}>
      <div className="ls-head">
        <h3>{t("أفضل الإعلانات", "Top ads")}</h3>
        {data?.total ? <small>{t(`${data.total} عميل جاء من الإعلانات`, `${data.total} customers came from ads`)}</small> : null}
      </div>
      <div className="ls-filters">
        <div className="ls-seg" role="group" aria-label={t("عرض حسب", "Show by")}>
          {levels.map(([id, label]) => <button key={id} type="button" aria-pressed={level === id} onClick={() => { setLevel(id); setShowAll(false); }}>{label}</button>)}
        </div>
        <div className="ls-seg" role="group" aria-label={t("فترة الإعلانات", "Ads period")}>
          {ranges.map(([start, label]) => {
            const end = start ? daysAgo(0) : "";
            return <button key={label} type="button" aria-pressed={!custom && from === start && to === end} onClick={() => { setCustom(false); setFrom(start); setTo(end); }}>{label}</button>;
          })}
          <button type="button" aria-pressed={custom} onClick={() => setCustom(true)}>{t("تاريخ محدد", "Dates")}</button>
        </div>
        <select aria-label={t("المنصة", "Platform")} value={platform} onChange={(event) => setPlatform(event.target.value)}>
          <option value="">{t("كل المنصات", "All platforms")}</option>
          {platforms.map((id) => <option key={id} value={id}>{platformName(id)}</option>)}
        </select>
        {custom ? (
          <div className="ls-dates">
            <label>{t("من تاريخ", "From")}<input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
            <label>{t("إلى تاريخ", "To")}<input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
          </div>
        ) : null}
      </div>

      {failed ? <p role="alert" className="ls-empty">{t("تعذر تحميل أرقام الإعلانات. حدّث الصفحة وجرّب مرة ثانية.", "Could not load the ad numbers. Refresh and try again.")}</p> : null}
      {!failed && data ? (
        <>
          {rows.length ? (
            <div className="ls-table-wrap">
              <table className="ls-table ls-ads">
                <thead>
                  <tr>{["#", levels.find(([id]) => id === level)![1], t("المسجلون", "Leads"), stageDisplayLabel("مؤهل", lang), stageDisplayLabel("تم الحجز", lang), stageDisplayLabel("فاز", lang)].map((heading) => <th key={heading}>{heading}</th>)}</tr>
                </thead>
                <tbody>
                  {visible.map((row, index) => (
                    <tr key={row.key}>
                      <td><span className="ls-rank">{index + 1}</span></td>
                      <td>
                        <b><bdi>{row.name}</bdi></b>
                        <small>{platformName(row.platform)}{row.parent ? <> · <bdi>{row.parent}</bdi></> : null}</small>
                        <i className="ls-meter"><em style={{ width: `${(row.leads / most) * 100}%` }} /></i>
                      </td>
                      <td><b>{row.leads}</b></td>
                      {[row.qualified, row.booked, row.sold].map((value, column) => <td key={column} className={value ? "" : "ls-zero"}>{value}{share(value, row.leads)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="ls-empty">
              <b>{data.total ? t("المنصة لم ترسل اسمًا لهذا المستوى في هذه الفترة.", "The platform sent no name at this level in this period.") : t("لا يوجد عملاء من الإعلانات في هذه الفترة.", "No customers from ads in this period.")}</b>
              {data.total ? null : <span>{t("أول ما يسجل عميل من إعلانك، يظهر هنا اسم الحملة والمجموعة والإعلان.", "As soon as a customer comes from your ad, its campaign, ad group and ad show here.")}</span>}
            </div>
          )}
          {rows.length > SHORT ? <button type="button" className="ls-link" onClick={() => setShowAll((value) => !value)}>{showAll ? t("عرض أقل", "Show less") : t(`عرض الكل (${rows.length})`, `Show all (${rows.length})`)}</button> : null}
          {rows.length && current?.unnamed ? <small className="ls-note">{t(`${current.unnamed} عميل لم ترسل المنصة اسم هذا المستوى لهم، فلا يظهرون في الترتيب.`, `${current.unnamed} customers are not ranked: the platform sent no name at this level for them.`)}</small> : null}
        </>
      ) : null}
    </section>
  );
}
