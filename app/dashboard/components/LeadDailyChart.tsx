"use client";

import { useState } from "react";
import { useLanguage } from "../i18n";

export type LeadDay = { date: string; newCustomers: number; visitsBooked: number; visitsScheduled: number; attended: number };

/** Smallest round number at or above `value` that splits into whole steps. */
function niceMax(value: number) {
  for (let unit = 1; ; unit *= 10) for (const step of [1, 2, 5]) if (step * unit * 4 >= value) return step * unit * 4;
}

/** New customers and booked visits day by day; pointing at a day (or tapping it) shows its four numbers. */
export default function LeadDailyChart({ days }: { days: LeadDay[] }) {
  const { t, language } = useLanguage();
  const locale = language === "en" ? "en-GB" : "ar-SA-u-ca-gregory-nu-latn";
  const format = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  const [picked, setPicked] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const most = Math.max(0, ...days.map((day) => Math.max(day.newCustomers, day.visitsBooked)));
  const max = niceMax(Math.max(1, most));
  const every = Math.ceil(days.length / 7);
  const day = picked === null ? null : days[picked];
  const columns: Array<[keyof Omit<LeadDay, "date">, string]> = [["newCustomers", t("عملاء جدد", "New customers")], ["visitsBooked", t("حجزوا موعدًا", "Booked a visit")], ["visitsScheduled", t("زيارات مجدولة", "Visits scheduled")], ["attended", t("حضروا", "Came")]];

  return (
    <>
      <div className="ls-legend">
        <span><i className="ls-c1" />{columns[0][1]}</span>
        <span><i className="ls-c2" />{columns[1][1]}</span>
        <button type="button" className="ls-link" aria-pressed={asTable} onClick={() => setAsTable((value) => !value)}>{asTable ? t("عرض كرسم", "Show as chart") : t("عرض كجدول", "Show as table")}</button>
      </div>
      {asTable ? (
        <div className="ls-table-wrap ls-days-table">
          <table className="ls-table">
            <thead><tr><th>{t("اليوم", "Day")}</th>{columns.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead>
            <tbody>{[...days].reverse().map((row) => <tr key={row.date}><td><b>{format(row.date, { weekday: "long" })}</b> <small>{format(row.date, { day: "numeric", month: "long" })}</small></td>{columns.map(([key]) => <td key={key} className={row[key] ? "" : "ls-zero"}>{row[key]}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="ls-chart" onMouseLeave={() => setPicked(null)}>
          <div className="ls-axis" aria-hidden="true">{[max, max / 2, 0].map((value) => <span key={value}>{value}</span>)}</div>
          <div className="ls-plot" role="img" aria-label={t("العملاء الجدد والمواعيد المحجوزة لكل يوم. الأرقام في عرض الجدول.", "New customers and booked visits per day. The numbers are in the table view.")}>
            <div className="ls-grid" aria-hidden="true"><i /><i /><i /></div>
            {days.map((row, index) => (
              <div key={row.date} className={`ls-day${picked === index ? " on" : ""}`} onMouseEnter={() => setPicked(index)} onClick={() => setPicked(index)}>
                <div className="ls-bars">
                  <span className="ls-c1" style={{ height: `${(row.newCustomers / max) * 100}%` }} />
                  <span className="ls-c2" style={{ height: `${(row.visitsBooked / max) * 100}%` }} />
                </div>
                <small>{(days.length - 1 - index) % every === 0 ? `${Number(row.date.slice(8))}/${Number(row.date.slice(5, 7))}` : ""}</small>
              </div>
            ))}
            {day && picked !== null ? (
              <div className="ls-tip" style={{ ...(picked < days.length / 2 ? { insetInlineStart: `calc(${((picked + 1) / days.length) * 100}% + 6px)` } : { insetInlineEnd: `calc(${((days.length - picked) / days.length) * 100}% + 6px)` }) }}>
                <b>{format(day.date, { weekday: "long", day: "numeric", month: "long" })}</b>
                {columns.map(([key, label], index) => <span key={key}><i className={index === 0 ? "ls-c1" : index === 1 ? "ls-c2" : ""} />{label}<strong>{day[key]}</strong></span>)}
              </div>
            ) : null}
            {most === 0 ? <p className="ls-chart-empty">{t("لا يوجد نشاط في هذه الفترة", "No activity in this period")}</p> : null}
          </div>
        </div>
      )}
    </>
  );
}
