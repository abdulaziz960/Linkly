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
  const platforms = [...new Set([...(data?.platforms ?? []), ...(platform ? [platform] : [])])];
  const cell = { padding: "10px 5px", verticalAlign: "top" } as const;
  // One row on a phone too, where the page's own tabs stack.
  const tabs = { marginTop: 0, display: "flex", flexDirection: "row", flexWrap: "nowrap", width: "auto", maxWidth: "100%" } as const;
  const field = { minHeight: 44, width: "100%", padding: "0 12px", borderRadius: 10, border: "1px solid var(--line, #cfdcd9)", backgroundColor: "var(--surface, #fff)", color: "inherit", font: "inherit" } as const;
  const share = (count: number, leads: number) => (count ? <small style={{ display: "block", opacity: 0.65 }}>{Math.round((count / leads) * 100)}{t("٪", "%")}</small> : null);

  return (
    <section aria-label={t("أفضل الإعلانات", "Top ads")} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12, minWidth: 0 }}>
      <h3 style={{ margin: 0, fontSize: 16 }}>{t("أفضل الإعلانات", "Top ads")}</h3>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <div className="pipeline-tabs" role="group" aria-label={t("عرض حسب", "Show by")} style={tabs}>
          {levels.map(([id, label]) => <button key={id} type="button" aria-pressed={level === id} onClick={() => { setLevel(id); setShowAll(false); }}>{label}</button>)}
        </div>
        <div className="pipeline-tabs" role="group" aria-label={t("فترة الإعلانات", "Ads period")} style={tabs}>
          {ranges.map(([start, label]) => {
            const end = start ? daysAgo(0) : "";
            return <button key={label} type="button" aria-pressed={from === start && to === end} onClick={() => { setFrom(start); setTo(end); }}>{label}</button>;
          })}
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10, maxWidth: 560 }}>
        <label style={{ display: "grid", gap: 4 }}><small>{t("المنصة", "Platform")}</small>
          <select style={{ ...field, paddingInlineEnd: 34 }} value={platform} onChange={(event) => setPlatform(event.target.value)}>
            <option value="">{t("كل المنصات", "All platforms")}</option>
            {platforms.map((id) => <option key={id} value={id}>{platformName(id)}</option>)}
          </select>
        </label>
        <label style={{ display: "grid", gap: 4 }}><small>{t("من تاريخ", "From")}</small><input type="date" style={field} value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
        <label style={{ display: "grid", gap: 4 }}><small>{t("إلى تاريخ", "To")}</small><input type="date" style={field} value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
      </div>

      {failed ? <p role="alert" style={{ margin: 0 }}>{t("تعذر تحميل أرقام الإعلانات. حدّث الصفحة وجرّب مرة ثانية.", "Could not load the ad numbers. Refresh and try again.")}</p> : null}
      {!failed && data ? (
        <>
          <p style={{ margin: 0, opacity: 0.8 }}>{t(`${data.total} عميل جاء من الإعلانات في هذه الفترة.`, `${data.total} customers came from ads in this period.`)}</p>
          {rows.length ? (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>{["#", levels.find(([id]) => id === level)![1], t("المسجلون", "Leads"), stageDisplayLabel("مؤهل", lang), stageDisplayLabel("تم الحجز", lang), stageDisplayLabel("فاز", lang)].map((heading) => <th key={heading} style={{ ...cell, textAlign: "start", fontWeight: 600, fontSize: 13, opacity: 0.75 }}>{heading}</th>)}</tr>
                </thead>
                <tbody>
                  {visible.map((row, index) => (
                    <tr key={row.key} style={{ borderTop: "1px solid var(--line, #e6ecea)" }}>
                      <td style={cell}>{index + 1}</td>
                      <td style={{ ...cell, overflowWrap: "anywhere" }}><b><bdi>{row.name}</bdi></b><br /><small style={{ opacity: 0.65 }}>{platformName(row.platform)}{row.parent ? <> · <bdi>{row.parent}</bdi></> : null}</small>
                        <span style={{ display: "block", marginTop: 6, height: 6, borderRadius: 6, background: "#0f766e", width: `${(row.leads / most) * 100}%`, minWidth: 6 }} /></td>
                      <td style={cell}><b>{row.leads}</b></td>
                      <td style={cell}>{row.qualified}{share(row.qualified, row.leads)}</td>
                      <td style={cell}>{row.booked}{share(row.booked, row.leads)}</td>
                      <td style={cell}>{row.sold}{share(row.sold, row.leads)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p style={{ margin: 0, opacity: 0.7 }}>{data.total ? t("المنصة لم ترسل اسمًا لهذا المستوى في هذه الفترة.", "The platform sent no name at this level in this period.") : t("لا يوجد عملاء من الإعلانات في هذه الفترة.", "No customers from ads in this period.")}</p>}
          {rows.length > SHORT ? <button type="button" className="secondary-action" style={{ justifySelf: "start" }} onClick={() => setShowAll((value) => !value)}>{showAll ? t("عرض أقل", "Show less") : t(`عرض الكل (${rows.length})`, `Show all (${rows.length})`)}</button> : null}
          {rows.length && current?.unnamed ? <small style={{ opacity: 0.7 }}>{t(`${current.unnamed} عميل لم ترسل المنصة اسم هذا المستوى لهم، فلا يظهرون في الترتيب.`, `${current.unnamed} customers are not ranked: the platform sent no name at this level for them.`)}</small> : null}
        </>
      ) : null}
    </section>
  );
}
