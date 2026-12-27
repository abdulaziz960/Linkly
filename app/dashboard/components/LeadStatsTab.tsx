"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLanguage } from "../i18n";
import { stageDisplayLabel } from "../stage-labels";
import { useClinic } from "../hooks/use-clinic";
import LeadAdStats from "./LeadAdStats";
import LeadDailyChart, { type LeadDay } from "./LeadDailyChart";

type Stats = { days: LeadDay[]; totals: Omit<LeadDay, "date">; stages: Array<{ stage: string; count: number }> };
type Group = { name: string; booked: number; attended: number; noShow: number; cancelled: number; sold: number };
type Report = { from: string; to: string; totals: Omit<Group, "name"> & { byAi: number; byStaff: number }; attendanceRate: number | null; saleRate: number | null; byProject: Group[]; byEmployee: Group[]; inventory: Array<{ name: string; total: number; available: number; reserved?: number; sold: number }> };

const icons = {
  person: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20c.8-4 3.8-6 7.5-6s6.7 2 7.5 6" /></>,
  calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="2.5" /><path d="M4 10h16M8.5 3v4M15.5 3v4" /></>,
  pin: <><path d="M12 21s7-6 7-11.5a7 7 0 0 0-14 0C5 15 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  check: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12.3 2.5 2.5 4.7-5" /></>
} satisfies Record<string, ReactNode>;

/** The numbers of the leads page: today, day by day, the ads behind the customers, the stages and the visits. */
export default function LeadStatsTab() {
  const { t, language } = useLanguage();
  const { enabled: clinic } = useClinic();
  const lang = language === "en" ? "en" : "ar";
  const [range, setRange] = useState(14);
  const [stats, setStats] = useState<Stats | null>(null);
  const [report, setReport] = useState<Report | null>(null);

  const load = useCallback(async (days: number) => {
    const [response, reportResponse] = await Promise.all([
      fetch(`/api/crm/stats?days=${days}`, { cache: "no-store" }).catch(() => null),
      fetch(`/api/crm/visit-report?days=${days}`, { cache: "no-store" }).catch(() => null)
    ]);
    const body = (await response?.json().catch(() => null)) as { ok?: boolean; data?: Stats } | null;
    if (body?.ok && body.data) setStats(body.data);
    const reportBody = (await reportResponse?.json().catch(() => null)) as { ok?: boolean; data?: Report } | null;
    if (reportBody?.ok && reportBody.data) setReport(reportBody.data);
  }, []);
  useEffect(() => {
    void load(range);
  }, [load, range]);

  const today = stats?.days[stats.days.length - 1];
  const percent = (value: number) => `${Math.round(value * 100)}${t("٪", "%")}`;
  const kpi = (icon: keyof typeof icons, label: string, value: number | undefined, total: number | undefined) => (
    <div className="ls-card ls-kpi">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{icons[icon]}</svg>
      <div>
        <span>{label}</span>
        <b>{value ?? 0}</b>
        <small>{t(`آخر ${range} يوم: ${total ?? 0}`, `Last ${range} days: ${total ?? 0}`)}</small>
      </div>
    </div>
  );
  const figure = (label: string, value: number, hint: string) => <div className="ls-figure"><span>{label}</span><b>{value}</b><small>{hint}</small></div>;
  const maxStage = Math.max(1, ...(stats?.stages.map((row) => row.count) ?? [1]));
  const allStages = stats?.stages.reduce((sum, row) => sum + row.count, 0) ?? 0;
  const groups = report ? [{ title: clinic ? t("حسب الطبيب", "By doctor") : t("حسب المشروع", "By project"), rows: report.byProject }, { title: t("حسب الموظف", "By employee"), rows: report.byEmployee }] : [];

  return (
    <div className="lead-stats">
      <header className="ls-head">
        <h3>{t("اليوم", "Today")}</h3>
        <div className="ls-seg" role="group" aria-label={t("الفترة", "Range")}>
          {[7, 14, 30].map((days) => <button key={days} type="button" aria-pressed={range === days} onClick={() => setRange(days)}>{days === 7 ? t("7 أيام", "7 days") : t(`${days} يوم`, `${days} days`)}</button>)}
        </div>
      </header>
      <div className="ls-kpis">
        {kpi("person", t("عملاء جدد", "New customers"), today?.newCustomers, stats?.totals.newCustomers)}
        {kpi("calendar", t("حددوا موعد زيارة", "Booked a visit"), today?.visitsBooked, stats?.totals.visitsBooked)}
        {kpi("pin", t("زيارات اليوم", "Visits today"), today?.visitsScheduled, stats?.totals.visitsScheduled)}
        {kpi("check", t("حضروا", "Came"), today?.attended, stats?.totals.attended)}
      </div>

      <div className="ls-row">
        <section className="ls-card">
          <h3>{t("العملاء والمواعيد حسب اليوم", "Customers and visits by day")}</h3>
          <LeadDailyChart key={range} days={stats?.days ?? []} />
        </section>
        <section className="ls-card">
          <div className="ls-head"><h3>{t("العملاء حسب المرحلة", "Customers by stage")}</h3><small>{t(`الكل: ${allStages}`, `All: ${allStages}`)}</small></div>
          <div className="ls-stages">
            {(stats?.stages ?? []).map((row) => (
              <div key={row.stage}>
                <span>{stageDisplayLabel(row.stage, lang)}</span>
                <b className={row.count ? "" : "ls-zero"}>{row.count}</b>
                <i><em style={{ width: `${(row.count / maxStage) * 100}%` }} /></i>
              </div>
            ))}
          </div>
        </section>
      </div>

      <LeadAdStats />

      {report ? (
        <section className="ls-card">
          <h3>{t("تقرير الزيارات", "Visit report")}</h3>
          <div className="ls-figures">
            {figure(t("زيارات محجوزة", "Booked"), report.totals.booked, t(`الذكاء الاصطناعي ${report.totals.byAi} · الموظفون ${report.totals.byStaff}`, `AI ${report.totals.byAi} · staff ${report.totals.byStaff}`))}
            {figure(t("حضروا", "Came"), report.totals.attended, report.attendanceRate === null ? t("لا بيانات بعد", "no data yet") : t(`نسبة الحضور ${percent(report.attendanceRate)}`, `attendance ${percent(report.attendanceRate)}`))}
            {figure(t("لم يحضروا", "No-show"), report.totals.noShow, t(`ملغاة ${report.totals.cancelled}`, `cancelled ${report.totals.cancelled}`))}
            {clinic ? null : figure(t("اشتروا بعد الزيارة", "Bought after a visit"), report.totals.sold, report.saleRate === null ? t("لا بيانات بعد", "no data yet") : t(`من الحاضرين ${percent(report.saleRate)}`, `of those who came ${percent(report.saleRate)}`))}
          </div>
          {groups.some((group) => group.rows.length) ? (
            <div className="ls-pair">
              {groups.map((group) => (
                <div key={group.title} className="ls-table-wrap">
                  <table className="ls-table">
                    <thead><tr>{[group.title, t("محجوزة", "Booked"), t("حضروا", "Came"), t("لم يحضروا", "No-show"), t("ملغاة", "Cancelled"), ...(clinic ? [] : [t("اشتروا", "Bought")])].map((heading) => <th key={heading}>{heading}</th>)}</tr></thead>
                    <tbody>
                      {group.rows.map((row) => <tr key={row.name}><td><b>{row.name}</b></td>{[row.booked, row.attended, row.noShow, row.cancelled, ...(clinic ? [] : [row.sold])].map((value, index) => <td key={index} className={value ? "" : "ls-zero"}>{value}</td>)}</tr>)}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          ) : <p className="ls-empty">{t("لا توجد زيارات في هذه الفترة.", "No visits in this period.")}</p>}
        </section>
      ) : null}

      {!clinic && report?.inventory.length ? (
        <section className="ls-card">
          <h3>{t("المخزون حسب المشروع", "Stock by project")}</h3>
          <div className="ls-table-wrap">
            <table className="ls-table">
              <thead><tr>{[t("المشروع", "Project"), t("الكلي", "Total"), t("المتاح", "Available"), t("المحجوز", "Reserved"), t("المباع", "Sold")].map((heading) => <th key={heading}>{heading}</th>)}</tr></thead>
              <tbody>{report.inventory.map((row) => <tr key={row.name}><td><b>{row.name}</b></td>{[row.total, row.available, row.reserved ?? 0, row.sold].map((value, index) => <td key={index} className={value ? "" : "ls-zero"}>{value}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
