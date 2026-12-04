"use client";

import { useMemo, useState } from "react";
import type { Campaign } from "../types";
import { RANKING_MIN_NUMBERS, rankCampaigns } from "../../../lib/campaign-engagement";
import { useLanguage } from "../i18n";
import ReportFilters, { downloadReportExcel } from "./ReportFilters";
import { DonutChart, LineChart } from "./MiniCharts";
import { FAILURE_DETAIL, formatRate, type CampaignStats, type FailureReasonKey } from "../../../lib/campaign-metrics";

const failureLabels = FAILURE_DETAIL;
const failureColors = ["#d9534f", "#f0ad4e", "#8e6bbf", "#4a90d9", "#e87ca0", "#5bb5a2", "#91a29e"];

const launched = new Set(["قيد الإرسال", "الحملة أنجزت"]);

type Row = {
  campaign: Campaign;
  stats: CampaignStats;
  day: string;
  /** Numbers with an outcome: the five states below add up to it. */
  counted: number;
  notReceived: number;
  notOpened: number;
  openedNoAction: number;
  interacted: number;
  unsubscribed: number;
  openRate: number;
  interactRate: number;
};

function dayOf(campaign: Campaign) {
  return (campaign.sentAt || campaign.updatedAt || "").slice(0, 10);
}

function buildRow(campaign: Campaign): Row | null {
  const buckets = campaign.stats?.buckets;
  if (!campaign.stats || !buckets) return null;
  const counted = buckets.notReceived + buckets.notOpened + buckets.opened + buckets.clicked + buckets.unsubscribed;
  if (counted <= 0) return null;
  return {
    campaign,
    stats: campaign.stats,
    day: dayOf(campaign),
    counted,
    notReceived: buckets.notReceived,
    notOpened: buckets.notOpened,
    openedNoAction: buckets.opened,
    interacted: buckets.clicked,
    unsubscribed: buckets.unsubscribed,
    openRate: formatRate(buckets.opened + buckets.clicked, counted),
    interactRate: formatRate(buckets.clicked, counted)
  };
}

/** Tab 1: the comprehensive campaign report - filters, KPIs, best/worst campaign, daily trend, error analysis, comparison table. */
export default function CampaignPerformanceReport({ campaigns, onRefresh }: { campaigns: Campaign[]; onRefresh?: () => void | Promise<void> }) {
  const { t } = useLanguage();
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [campaignId, setCampaignId] = useState("");

  const allRows = useMemo(() => campaigns.filter((campaign) => launched.has(campaign.status)).map(buildRow).filter((row): row is Row => Boolean(row)), [campaigns]);
  const rows = useMemo(() => allRows.filter((row) => {
    if (campaignId && row.campaign.id !== campaignId) return false;
    if (dateFrom && row.day < dateFrom) return false;
    if (dateTo && row.day > dateTo) return false;
    return true;
  }), [allRows, campaignId, dateFrom, dateTo]);

  const totals = useMemo(() => rows.reduce((acc, row) => ({
    counted: acc.counted + row.counted,
    notReceived: acc.notReceived + row.notReceived,
    notOpened: acc.notOpened + row.notOpened,
    openedNoAction: acc.openedNoAction + row.openedNoAction,
    interacted: acc.interacted + row.interacted,
    unsubscribed: acc.unsubscribed + row.unsubscribed,
    cost: acc.cost + (row.campaign.cost ?? 0)
  }), { counted: 0, notReceived: 0, notOpened: 0, openedNoAction: 0, interacted: 0, unsubscribed: 0, cost: 0 }), [rows]);

  const { best, worst, smallOnly } = rankCampaigns(rows);

  const trend = useMemo(() => {
    const byDay = new Map<string, { sent: number; read: number; interacted: number }>();
    for (const row of rows) {
      if (!row.day) continue;
      const entry = byDay.get(row.day) ?? { sent: 0, read: 0, interacted: 0 };
      entry.sent += row.stats.sent; entry.read += row.openedNoAction + row.interacted; entry.interacted += row.interacted;
      byDay.set(row.day, entry);
    }
    const days = [...byDay.keys()].sort();
    return { days, entries: days.map((day) => byDay.get(day)!) };
  }, [rows]);

  const reasons = useMemo(() => {
    const map = new Map<FailureReasonKey, number>();
    for (const row of rows) for (const reason of row.stats.failureReasons) map.set(reason.key, (map.get(reason.key) ?? 0) + reason.count);
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const pct = (part: number) => `${formatRate(part, totals.counted).toLocaleString("en-US")}%`;
  const num = (value: number) => value.toLocaleString("en-US");

  return (
    <div className="seg-tab-stack">
      <ReportFilters
        campaigns={allRows.map((row) => ({ id: row.campaign.id, name: row.campaign.name }))}
        campaignId={campaignId}
        onCampaign={setCampaignId}
        onRange={(from, to) => { setDateFrom(from); setDateTo(to); }}
        onRefresh={onRefresh ?? (() => undefined)}
        exportDisabled={!rows.length}
        onExport={() => downloadReportExcel("campaign-report.xlsx", t("مقارنة الحملات", "Campaign comparison"), [
          { header: t("الحملة", "Campaign"), key: "name", width: 28 }, { header: t("التاريخ", "Date"), key: "day" }, { header: t("الأرقام", "Numbers"), key: "counted" },
          { header: t("لم يستلم", "Not received"), key: "notReceived" }, { header: t("بلا إيصال قراءة", "No read receipt"), key: "notOpened" }, { header: t("فتحها بدون ضغط", "Opened, no click"), key: "openedNoAction" },
          { header: t("تفاعل", "Interacted"), key: "interacted" }, { header: t("ألغى الاشتراك", "Unsubscribed"), key: "unsubscribed" }, { header: t("نسبة الفتح %", "Open rate %"), key: "openRate" }, { header: t("نسبة التفاعل %", "Interaction rate %"), key: "interactRate" }
        ], rows.map((row) => ({ name: row.campaign.name, day: row.day, counted: row.counted, notReceived: row.notReceived, notOpened: row.notOpened, openedNoAction: row.openedNoAction, interacted: row.interacted, unsubscribed: row.unsubscribed, openRate: row.openRate, interactRate: row.interactRate })))}
      />

      <>
          <div className="seg-kpis">
            <div className="seg-kpi"><span>{t("الحملات", "Campaigns")}</span><b>{num(rows.length)}</b></div>
            <div className="seg-kpi"><span>{t("الأرقام", "Numbers")}</span><b>{num(totals.counted)}</b></div>
            <div className="seg-kpi seg-kpi-bad"><span>{t("لم يستلم الرسالة", "Didn't receive")}</span><b>{num(totals.notReceived)}</b><small>{pct(totals.notReceived)}</small></div>
            <div className="seg-kpi seg-kpi-warn"><span>{t("بلا إيصال قراءة", "No read receipt")}</span><b>{num(totals.notOpened)}</b><small>{pct(totals.notOpened)}</small></div>
            <div className="seg-kpi"><span>{t("فتحها بدون ضغط", "Opened, no click")}</span><b>{num(totals.openedNoAction)}</b><small>{pct(totals.openedNoAction)}</small></div>
            <div className="seg-kpi seg-kpi-good"><span>{t("تفاعل (نقر أو رد)", "Interacted")}</span><b>{num(totals.interacted)}</b><small>{pct(totals.interacted)}</small></div>
            <div className="seg-kpi seg-kpi-unsub"><span>{t("ألغى الاشتراك", "Unsubscribed")}</span><b>{num(totals.unsubscribed)}</b><small>{pct(totals.unsubscribed)}</small></div>
            <div className="seg-kpi"><span>{t("التكلفة (ر.س)", "Cost (SAR)")}</span><b>{totals.cost.toLocaleString("en-US", { maximumFractionDigits: 2 })}</b></div>
          </div>

          <div className="seg-banners">
            <div className="seg-banner seg-banner-good">
              <span>{t("أفضل أداء", "Best performance")}</span>
              {best ? (
                <>
                  <b>{best.campaign.name}</b>
                  <small>{t(`إجمالي المتفاعلين ${num(best.interacted)} من ${num(best.counted)} رقم · نسبة التفاعل ${best.interactRate}%`, `${num(best.interacted)} of ${num(best.counted)} interacted · interaction rate ${best.interactRate}%`)}</small>
                </>
              ) : (
                <>
                  <b>{t("لا توجد حملات مرسلة بعد", "No campaigns sent yet")}</b>
                  <small>{t("يظهر هنا أفضل حملة بعد أول إرسال.", "Your best campaign shows here after the first send.")}</small>
                </>
              )}
            </div>
            <div className="seg-banner seg-banner-warn">
              <span>{t("أضعف أداء", "Weakest performance")}</span>
              {best && worst && worst.campaign.id !== best.campaign.id ? (
                <>
                  <b>{worst.campaign.name}</b>
                  <small>{t(`إجمالي المتفاعلين ${num(worst.interacted)} من ${num(worst.counted)} رقم · نسبة التفاعل ${worst.interactRate}%`, `${num(worst.interacted)} of ${num(worst.counted)} interacted · interaction rate ${worst.interactRate}%`)}</small>
                </>
              ) : (
                <>
                  <b>{t("لا توجد حملة للمقارنة بعد", "No campaign to compare yet")}</b>
                  <small>{t("يظهر هنا أضعف أداء عند وجود حملتين مرسلتين على الأقل.", "The weakest performer shows here once two campaigns have been sent.")}</small>
                </>
              )}
            </div>
          </div>

          {rows.length ? (
            <p className="seg-rank-basis">
              {smallOnly
                ? t(`الترتيب حسب إجمالي المتفاعلين. كل الحملات هنا أقل من ${RANKING_MIN_NUMBERS} رقمًا، فالمقارنة غير دقيقة.`, `Ranked by the total who interacted. Every campaign here has under ${RANKING_MIN_NUMBERS} numbers, so the comparison is rough.`)
                : t(`الترتيب حسب إجمالي المتفاعلين، بين الحملات التي فيها ${RANKING_MIN_NUMBERS} رقمًا فأكثر (التجارب الصغيرة لا تدخل).`, `Ranked by the total who interacted, among campaigns with ${RANKING_MIN_NUMBERS} numbers or more (small tests are left out).`)}
            </p>
          ) : null}

          <div className="seg-charts">
            <div className="panel">
              <div className="panel-head"><h2>{t("الاتجاه اليومي", "Daily trend")}</h2></div>
              <div className="panel-body">
                <p className="muted-copy">{t("حسب تاريخ إرسال كل حملة.", "By each campaign's send date.")}</p>
                <LineChart
                  labels={trend.days.map((day) => day.slice(5))}
                  series={[
                    { label: t("مرسلة", "Sent"), color: "#4a90d9", values: trend.entries.map((entry) => entry.sent) },
                    { label: t("فُتحت", "Opened"), color: "#f0ad4e", values: trend.entries.map((entry) => entry.read) },
                    { label: t("تفاعل", "Interacted"), color: "#2e9e6b", values: trend.entries.map((entry) => entry.interacted) }
                  ]}
                />
              </div>
            </div>
            <div className="panel">
              <div className="panel-head"><h2>{t("تحليل الأخطاء", "Error analysis")}</h2></div>
              <div className="panel-body">
                {reasons.length ? (
                  <DonutChart centerLabel={t("فشل", "Failed")} slices={reasons.map(([key, value], index) => ({ label: t(failureLabels[key][0], failureLabels[key][1]), value, color: failureColors[index % failureColors.length] }))} />
                ) : <p className="muted-copy">{t("لا توجد أخطاء إرسال", "No delivery errors")}</p>}
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head"><h2>{t("مقارنة الحملات", "Campaign comparison")}</h2></div>
            <div className="panel-body table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t("الحملة", "Campaign")}</th><th>{t("التاريخ", "Date")}</th><th>{t("الأرقام", "Numbers")}</th>
                    <th>{t("لم يستلم", "Not received")}</th><th>{t("بلا إيصال قراءة", "No read receipt")}</th><th>{t("فتحها بدون ضغط", "Opened, no click")}</th>
                    <th>{t("تفاعل", "Interacted")}</th><th>{t("ألغى الاشتراك", "Unsub.")}</th><th>{t("نسبة الفتح", "Open rate")}</th><th>{t("نسبة التفاعل", "Interaction rate")}</th>
                  </tr>
                </thead>
                <tbody>
                  {!rows.length ? <tr><td colSpan={10}>{t("سيظهر هنا أداء حملاتك بعد أول إرسال.", "Your campaigns' performance will show here after the first send.")}</td></tr> : null}
                  {rows.map((row) => (
                    <tr key={row.campaign.id}>
                      <td><b>{row.campaign.name}</b></td>
                      <td>{row.day || "-"}</td>
                      <td>{num(row.counted)}</td>
                      <td>{num(row.notReceived)}</td>
                      <td>{num(row.notOpened)}</td>
                      <td>{num(row.openedNoAction)}</td>
                      <td>{num(row.interacted)}</td>
                      <td>{num(row.unsubscribed)}</td>
                      <td><span className="seg-rate">{row.openRate}%</span></td>
                      <td><span className="seg-rate seg-rate-good">{row.interactRate}%</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
      </>
    </div>
  );
}
