"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import type { VisitCount, VisitReport, VisitTotals } from "../../../lib/visit-store";
import { cityName, dayOf, pageName, VISIT_RANGES, visitChange, type VisitRange } from "../../../lib/visits";
import { BarChart, BarList, CHART_COLORS, Donut, LineChart } from "../ds/charts";
import type { IconName } from "../ds/Icon";
import { Button, EmptyState, Segmented, StatCard } from "../ds/primitives";

const UNKNOWN = "غير معروف";
const NAMES: Record<string, string> = {
  mobile: "جوال", desktop: "كمبيوتر", tablet: "جهاز لوحي",
  direct: "زيارة مباشرة", google: "Google", bing: "Bing", yahoo: "Yahoo", duckduckgo: "DuckDuckGo", x: "تويتر (X)", instagram: "إنستغرام", facebook: "فيسبوك",
  linkedin: "LinkedIn", tiktok: "تيك توك", snapchat: "سناب شات", youtube: "يوتيوب", whatsapp: "واتساب", telegram: "تيليجرام", chatgpt: "ChatGPT", gemini: "Gemini", perplexity: "Perplexity", claude: "Claude",
  chrome: "Chrome", safari: "Safari", edge: "Edge", firefox: "Firefox", opera: "Opera", samsung: "متصفح سامسونج",
  ios: "آيفون وآيباد (iOS)", android: "أندرويد", windows: "ويندوز", macos: "ماك", linux: "لينكس"
};
const named = (name: string) => (name ? NAMES[name] ?? name : UNKNOWN);
const DEVICE_COLORS: Record<string, string> = { mobile: CHART_COLORS[0], desktop: CHART_COLORS[2], tablet: CHART_COLORS[1] };

const METRICS = [{ value: "visits", label: "الزيارات" }, { value: "visitors", label: "الزوار" }, { value: "views", label: "المشاهدات" }] as const;
type Metric = (typeof METRICS)[number]["value"];

const regions = new Intl.DisplayNames(["ar"], { type: "region" });
const countryName = (code: string) => (code ? regions.of(code) ?? code : UNKNOWN);
const whole = (value: number) => value.toLocaleString("en-US");
/** Chart axis: a quarter of a small number is not a number of visits. */
const axis = (value: number) => (Number.isInteger(value) ? whole(value) : "");
const dayFormat = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "short", timeZone: "UTC" });
const longFormat = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`));
const longDay = (day: string) => longFormat.format(new Date(`${day}T00:00:00Z`));
const hourLabel = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? "ص" : "م"}`;
const perVisit = (totals: VisitTotals) => (totals.visits ? totals.views / totals.visits : 0);

function Panel({ title, note, children, actions }: { title: string; note?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="ds-card ds-card-pad va-panel">
      <div className="ds-card-head"><div><h3>{title}</h3>{note ? <p>{note}</p> : null}</div>{actions}</div>
      {children}
    </section>
  );
}

export default function AnalyticsView({ report }: { report: VisitReport }) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [metric, setMetric] = useState<Metric>("visits");
  const { period, totals, previous, comparable } = report;
  const chosen = period.range === "day" || period.range === "custom" ? period.range : null;
  const [picking, setPicking] = useState<"day" | "custom" | null>(chosen);
  const today = dayOf(new Date());
  // The two dates limit each other in the phone's calendar.
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  // New dates arrived (also with the browser's back button): the control follows them.
  const [shown, setShown] = useState(period);
  if (shown !== period) { setShown(period); setPicking(chosen); setFrom(period.from); setTo(period.to); }
  const go = (query: string) => startLoading(() => router.push(`/linkly-admin007/analytics?${query}`, { scroll: false }));

  const share = (count: number, total: number) => `${total ? Math.round((count / total) * 100) : 0}%`;
  const rows = (items: VisitCount[], total: number, label: (item: VisitCount) => string = (item) => named(item.name), hint?: (item: VisitCount) => string) =>
    items.map((item) => ({ label: label(item), value: item.count, hint: [share(item.count, total), hint?.(item)].filter(Boolean).join(" · ") }));

  function pick(range: VisitRange) {
    const dates = range === "day" || range === "custom" ? range : null;
    setPicking(dates);
    if (!dates) go(`range=${range}`);
    else { setFrom(period.from); setTo(period.to); }
  }

  const hint = comparable ? (period.days === 1 ? "عن اليوم الذي قبله" : period.days === 2 ? "عن اليومين قبلها" : `عن ${period.days} ${period.days <= 10 ? "أيام" : "يومًا"} قبلها`) : "لا توجد فترة سابقة للمقارنة";
  function stat(label: string, icon: IconName, value: string, now: number, before: number, definition: string) {
    const change = comparable ? visitChange(now, before) : null;
    return <StatCard label={label} icon={icon} value={<span dir="ltr">{value}</span>} hint={hint} delta={change === null ? null : { value: Math.round(change), goodWhen: "up" }} help={{ term: label, definition }} />;
  }

  const labels = report.timeline.map((point) => (period.days === 1 ? hourLabel(Number(point.label)) : dayLabel(point.label)));
  const metricName = METRICS.find((item) => item.value === metric)!.label;
  const placeless = report.cities.length > 0 && report.cities.every((city) => !city.name);

  return (
    <div className="va" aria-busy={loading || undefined}>
      <div className="va-ranges">
        <Segmented<VisitRange> label="الفترة" value={picking ?? period.range} onChange={pick} options={[...VISIT_RANGES, { value: "day", label: "يوم محدد" }, { value: "custom", label: "من – إلى" }]} />
      </div>
      {picking ? (
        <form key={picking} className="va-dates" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          go(picking === "day" ? `day=${form.get("day")}` : `from=${form.get("from")}&to=${form.get("to")}`);
        }}>
          {picking === "day" ? <label>اليوم<input className="ds-input" type="date" name="day" required defaultValue={period.to} max={today} /></label> : (
            <>
              <label>من<input className="ds-input" type="date" name="from" required defaultValue={period.from} max={to} onChange={(event) => setFrom(event.target.value)} /></label>
              <label>إلى<input className="ds-input" type="date" name="to" required defaultValue={period.to} min={from} max={today} onChange={(event) => setTo(event.target.value || today)} /></label>
            </>
          )}
          <Button type="submit" variant="primary" loading={loading}>عرض</Button>
        </form>
      ) : null}
      <p className="va-period">{period.from === period.to ? longDay(period.from) : `${longDay(period.from)} – ${longDay(period.to)}`}{report.since ? ` · بدأ العد في ${longDay(dayOf(Date.parse(report.since)))}` : ""}</p>

      {totals.views === 0 ? (
        <section className="ds-card">
          <EmptyState icon="chart" title={report.since ? "لا توجد زيارات في هذه الفترة" : "لا توجد زيارات بعد"} description={report.since ? "اختر فترة ثانية من الأعلى." : "يبدأ العد من لحظة إطلاق هذه الصفحة، وتظهر الأرقام مع أول زيارة للموقع. الزيارات السابقة لا يمكن استرجاعها."} />
        </section>
      ) : (
        <>
          <div className="va-stats">
            {stat("الزيارات", "trendUp", whole(totals.visits), totals.visits, previous.visits, "كل مرة يدخل فيها شخص الموقع. إذا غاب نصف ساعة ورجع تُحسب زيارة جديدة.")}
            {stat("الزوار", "users", whole(totals.visitors), totals.visitors, previous.visitors, "عدد الزوار المختلفين في كل يوم. من يزور الموقع في يومين يُحسب مرتين، لأننا لا نحفظ هوية أحد.")}
            {stat("مشاهدات الصفحات", "layers", whole(totals.views), totals.views, previous.views, "كل صفحة فُتحت، حتى لو فتحها نفس الزائر أكثر من مرة.")}
            {stat("صفحات لكل زيارة", "scroll", perVisit(totals).toFixed(1), perVisit(totals), perVisit(previous), "كم صفحة يفتح الزائر في الزيارة الواحدة. كلما زاد الرقم كان الاهتمام أكبر.")}
          </div>

          <Panel title={period.days === 1 ? "الحركة خلال اليوم" : "الحركة خلال الفترة"} note={comparable ? "الخط المتقطع هو الفترة السابقة." : undefined}
            actions={<Segmented<Metric> label="المؤشر" value={metric} onChange={setMetric} options={[...METRICS]} />}>
            <LineChart labels={labels} format={axis} caption={`${metricName} خلال الفترة`} height={280} empty="لا توجد بيانات في هذه الفترة." series={[
              { name: metricName, color: CHART_COLORS[0], values: report.timeline.map((point) => point.current?.[metric] ?? null) },
              ...(comparable ? [{ name: "الفترة السابقة", color: CHART_COLORS[4], dashed: true, values: report.timeline.map((point) => point.previous[metric]) }] : [])
            ]} />
          </Panel>

          <div className="va-wide">
            <Panel title="الصفحات الأكثر زيارة" note="حسب عدد المشاهدات">
              <BarList format={whole} rows={rows(report.pages, totals.views, (item) => pageName(item.name), (item) => (pageName(item.name) === item.name ? "" : item.name))} />
            </Panel>
            <Panel title="المدن" note="حسب عدد الزيارات، والموقع تقريبي">
              <BarList format={whole} rows={report.cities.map((city) => ({
                label: city.name ? cityName(city.name) : UNKNOWN, value: city.count, hint: [share(city.count, totals.visits), city.name ? countryName(city.country) : ""].filter(Boolean).join(" · ")
              }))} />
              {placeless ? <p className="va-note">لم تصلنا مدينة أي زيارة في هذه الفترة.</p> : null}
            </Panel>
          </div>

          <div className="va-thirds">
            <Panel title="الأجهزة" note="حسب عدد الزيارات">
              <Donut caption="الزيارات حسب نوع الجهاز" centerLabel="زيارة" format={whole} slices={report.devices.map((item) => ({ label: named(item.name), value: item.count, color: DEVICE_COLORS[item.name] ?? CHART_COLORS[4] }))} />
            </Panel>
            <Panel title="مصادر الزيارات" note="من أين وصل الزائر">
              <BarList format={whole} rows={rows(report.sources, totals.visits)} />
            </Panel>
            <Panel title="الدول" note="حسب عدد الزيارات">
              <BarList format={whole} rows={rows(report.countries, totals.visits, (item) => countryName(item.name))} />
            </Panel>
          </div>

          <div className="va-thirds">
            <Panel title="المتصفحات" note="حسب عدد الزيارات">
              <BarList format={whole} rows={rows(report.browsers, totals.visits)} />
            </Panel>
            <Panel title="أنظمة التشغيل" note="حسب عدد الزيارات">
              <BarList format={whole} rows={rows(report.systems, totals.visits)} />
            </Panel>
            <Panel title="أوقات الزيارة" note="المشاهدات في كل 3 ساعات، بتوقيت الرياض">
              <BarChart caption="المشاهدات حسب وقت اليوم" format={axis} height={230} labels={Array.from({ length: 8 }, (_, index) => hourLabel(index * 3))}
                values={Array.from({ length: 8 }, (_, index) => report.hours.slice(index * 3, index * 3 + 3).reduce((sum, value) => sum + value, 0))} />
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
