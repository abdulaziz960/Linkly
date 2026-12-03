"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { addUp, changePercent, formatSar, monthLabel, monthName, shiftMonth } from "../../../lib/finance-report";
import type { FinanceMonth } from "../../../lib/finance-store";
import { BarList, CHART_COLORS, Donut } from "../ds/charts";
import Icon from "../ds/Icon";
import { Button, DeltaChip, EmptyState, Segmented } from "../ds/primitives";

const SERIES = [
  { key: "expenses", label: "المصروفات" },
  { key: "collected", label: "الإيرادات" },
  { key: "profit", label: "إجمالي الربح" }
] as const;
const whole = (value: number) => Math.round(value).toLocaleString("en-US");

/**
 * One year at a time (or all of them, a line per year), so the page stays the same size however many months pile up:
 * the totals, the months on record, how they moved, where the money came from and where it went.
 */
export default function FinanceOverview({ data }: { data: FinanceMonth }) {
  const router = useRouter();
  const { months } = data.history;
  const years = [...new Set(months.map((row) => row.month.slice(0, 4)))];
  const [year, setYear] = useState(() => (years.includes(data.currentMonth.slice(0, 4)) ? data.currentMonth.slice(0, 4) : years[0] ?? "all"));
  const everything = year === "all";
  const inView = everything ? months : months.filter((row) => row.month.startsWith(year));
  const total = addUp(inView);
  const { byKind, byVendor } = total;
  const recorded = new Set(months.map((row) => row.month));
  const [chosen, setChosen] = useState(() => data.months.find((month) => !recorded.has(month)) ?? data.currentMonth);
  const onPick = (month: string) => router.push(`/linkly-admin007/finance?month=${month}`);
  // The lines of the table and the columns of the chart: the year's months, or one per year.
  const periods = everything
    ? years.map((at) => ({ ...addUp(months.filter((row) => row.month.startsWith(at))), key: at, label: at, short: at, action: `سنة ${at}`, open: () => setYear(at) }))
    : inView.map((row) => ({ ...row, key: row.month, label: monthLabel(row.month), short: monthName(row.month), action: monthLabel(row.month), open: () => onPick(row.month) }));
  const start = () => router.push(`/linkly-admin007/finance?month=${chosen}${recorded.has(chosen) ? "" : "&new=1"}`);
  // Oldest first, which in a right-to-left row puts it on the right.
  const shown = periods.slice(0, 12).reverse();
  const top = Math.max(1, ...shown.flatMap((row) => [row.expenses, row.collected, row.profit]));
  const bottom = Math.min(0, ...shown.map((row) => row.profit));
  const span = top - bottom;
  const zero = (-bottom / span) * 100;
  // The indicator compares the last two finished months; the running one is not complete yet.
  const last = months.find((row) => row.month < data.currentMonth);
  const before = last ? months.find((row) => row.month === shiftMonth(last.month, -1)) : undefined;
  const moved = last && before ? changePercent(last.profit, before.profit) : null;
  const loss = total.profit < 0;

  // Called as a function, not a component, so the chosen month survives re-renders.
  function newReport() {
    return (
      <div className="fin-new">
        <select className="ds-input" aria-label="شهر التقرير الجديد" value={chosen} onChange={(event) => setChosen(event.target.value)}>
          {data.months.map((month) => <option key={month} value={month}>{monthLabel(month)}{recorded.has(month) ? " (مسجل)" : ""}</option>)}
        </select>
        <Button variant="primary" icon="plus" onClick={start}>إضافة تقرير شهري جديد</Button>
      </div>
    );
  }

  return (
    <section className="fin-all" id="all-months" aria-labelledby="all-months-h">
      <header>
        <div><h2 id="all-months-h">{everything ? "إجمالي كل السنوات" : `إجمالي سنة ${year}`}</h2><p>حسب ما هو محفوظ{inView.length ? ` · عدد الشهور: ${inView.length}` : ""}.</p></div>
        {last && before && moved !== null ? <span className="fin-indicator">ربح {monthName(last.month)} مقارنة بشهر {monthName(before.month)} <DeltaChip value={moved} goodWhen="up" /></span> : null}
      </header>
      {months.length === 0 ? <><EmptyState icon="chart" title="لا بيانات بعد" description="يظهر الإجمالي مع أول دفعة أو مصروف." />{newReport()}</> : (
        <>
          <div className="fin-years">
            <Segmented label="السنة" value={year} onChange={setYear} options={[...years.map((at) => ({ value: at, label: at })), { value: "all", label: "كل السنوات" }]} />
          </div>
          <dl className="fin-totals">
            <div data-kind="expenses"><dt><Icon name="receipt" size={15} />المصروفات</dt><dd><span dir="ltr">{formatSar(total.expenses)}</span> <small>ر.س</small></dd></div>
            <div data-kind="collected"><dt><Icon name="wallet" size={15} />الإيرادات</dt><dd><span dir="ltr">{formatSar(total.collected)}</span> <small>ر.س</small></dd></div>
            <div data-kind="vat"><dt><Icon name="scroll" size={15} />الضريبة</dt><dd><span dir="ltr">{formatSar(total.vat)}</span> <small>ر.س</small></dd></div>
            <div data-kind="profit" data-loss={loss || undefined}><dt><Icon name={loss ? "trendDown" : "trendUp"} size={15} />{loss ? "إجمالي الخسارة" : "إجمالي الربح"}</dt><dd><span dir="ltr">{formatSar(total.profit)}</span> <small>ر.س</small></dd></div>
          </dl>

          <div className="fin-months-head">
            <h3>{everything ? "السنوات" : "الشهور المسجلة"}</h3>
            {newReport()}
          </div>
          <div className="fin-months">
            <div className="ds-table-wrap">
              <table className="ds-table fin-history">
                <thead><tr><th>{everything ? "السنة" : "الشهر"}</th><th>المصروفات</th><th>الإيرادات</th><th>الضريبة</th><th>إجمالي الربح</th></tr></thead>
                <tbody>
                  {periods.map((row) => (
                    <tr key={row.key} onClick={row.open}>
                      <td data-label={everything ? "السنة" : "الشهر"}><button type="button" className="fin-link" onClick={(event) => { event.stopPropagation(); row.open(); }}>{row.label}<Icon name="chevronLeft" size={15} /></button></td>
                      <td data-label="المصروفات">{row.expenses ? <span dir="ltr">{formatSar(row.expenses)}</span> : <em>لم تُدخل</em>}</td>
                      <td data-label="الإيرادات"><span dir="ltr">{formatSar(row.collected)}</span></td>
                      <td data-label="الضريبة"><span dir="ltr">{formatSar(row.vat)}</span></td>
                      <td data-label="إجمالي الربح"><b className="fin-profit" dir="ltr" data-loss={row.profit < 0 || undefined}>{formatSar(row.profit)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="fin-panel">
            <div className="fin-panel-head">
              <h3>{everything ? "حركة السنوات" : "حركة الشهور"}</h3>
              <ul className="fin-legend">{SERIES.map((series) => <li key={series.key}><i data-series={series.key} aria-hidden="true" />{series.label}</li>)}</ul>
            </div>
            <div className="fin-chart">
              {shown.map((row) => (
                <button type="button" key={row.key} className="fin-col" onClick={row.open}
                  aria-label={`${row.action}: المصروفات ${formatSar(row.expenses)}، الإيرادات ${formatSar(row.collected)}، إجمالي الربح ${formatSar(row.profit)}`}>
                  <span className="fin-plot" aria-hidden="true">
                    <span className="fin-zero" style={{ bottom: `${zero}%` }} />
                    {SERIES.map((series) => {
                      const value = row[series.key];
                      const height = (Math.abs(value) / span) * 100;
                      return <span className="fin-slot" key={series.key}><i data-series={series.key} data-negative={value < 0 || undefined} style={{ height: `${height}%`, bottom: `${value < 0 ? zero - height : zero}%` }} /></span>;
                    })}
                    <span className="fin-tip">{SERIES.map((series) => <span key={series.key}><i data-series={series.key} />{series.label}<b dir="ltr">{formatSar(row[series.key])}</b></span>)}</span>
                  </span>
                  <span className="fin-col-label">{row.short}</span>
                  <b className="fin-col-value" dir="ltr" data-loss={row.profit < 0 || undefined}>{whole(row.profit)}</b>
                </button>
              ))}
            </div>
          </div>

          <div className="fin-split">
            <div className="fin-panel">
              <h3>كيف وصلت الإيرادات</h3>
              {total.collected > 0 ? <Donut caption="الإيرادات حسب طريقة الدفع" centerLabel="ر.س" format={whole} slices={[
                { label: "دفع إلكتروني", value: byKind.electronic, color: CHART_COLORS[2] },
                { label: "تحويل بنكي", value: byKind.bank, color: CHART_COLORS[0] },
                { label: "طرق أخرى", value: byKind.other, color: CHART_COLORS[1] }
              ].filter((slice) => slice.value > 0)} /> : <p className="fin-none">لا إيرادات بعد.</p>}
            </div>
            <div className="fin-panel">
              <h3>أين تذهب المصروفات</h3>
              <BarList format={(value) => `${formatSar(value)} ر.س`} empty="لم تُدخل مصروفات بعد." rows={byVendor.slice(0, 6).map((item) => ({ label: item.vendor, value: item.total }))} />
            </div>
          </div>

        </>
      )}
    </section>
  );
}
