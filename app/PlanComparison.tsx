import VatNote from "./VatNote";
import { CHANNEL_CAPABILITY, COMPARISON_ROWS, channelCell, liveCell, orderComparisonPlans, type ComparisonCell, type ComparisonPlan, type ComparisonRow } from "../lib/plan-comparison";
import { PLAN_ORDER } from "../lib/plan-access";
import { planFeatures } from "../lib/plan-features";
import { EMPTY_DISPLAY, isFeaturedPlan, shownPlanName, type PricingDisplay } from "../lib/pricing-display";
import ComparisonPrice from "./ComparisonPrice";
import s from "./PlanComparison.module.css";

/** `rows` replaces the general table (a business activity's own table, lib/activity-pricing.ts). */
type Props = { plans: Array<ComparisonPlan & { id: string }>; lang: "ar" | "en"; rows?: ComparisonRow[]; display?: PricingDisplay };

const copy = {
  ar: { title: "قارن بين الباقات والمزايا", sub: "كل ما تتضمنه كل باقة، في مكان واحد.", open: "عرض المقارنة الكاملة بين الباقات", close: "إخفاء المقارنة", swipe: "اسحب الجدول جانبيًا لرؤية كل الباقات", feature: "الميزة", included: "مشمول", notIncluded: "غير مشمول", onRequest: "حسب الطلب" },
  en: { title: "Compare plans and features", sub: "Everything each plan includes, in one place.", open: "Show the full plan comparison", close: "Hide the comparison", swipe: "Swipe the table sideways to see every plan", feature: "Feature", included: "Included", notIncluded: "Not included", onRequest: "On request" }
} as const;

function Cell({ cell, lang }: { cell: ComparisonCell; lang: "ar" | "en" }) {
  const text = copy[lang];
  if (cell === true) return <span className={s.yes} role="img" aria-label={text.included}>✓</span>;
  if (cell === false) return <span className={s.no} role="img" aria-label={text.notIncluded}>—</span>;
  return <span className={s.note}>{cell[lang]}</span>;
}

/** Feature-by-plan comparison table for the landing page (rows come from lib/plan-comparison.ts; numbers from the live plans). Collapsed by default so the plan cards stay the summary. */
export default function PlanComparison({ plans, lang, rows = COMPARISON_ROWS, display = EMPTY_DISPLAY }: Props) {
  const text = copy[lang];
  const ordered = orderComparisonPlans(plans);
  if (ordered.length < 2) return null;

  return (
    <details className={s.wrap} id="compare">
      <summary className={s.toggle}>
        <span className={s.head}>
          <span className={s.title}>{text.title}</span>
          <span className={s.sub}>{text.sub}</span>
        </span>
        <span className={s.toggleButton}><span className={s.whenClosed}>{text.open}</span><span className={s.whenOpen}>{text.close}</span></span>
      </summary>
      <p className={s.swipe}>{text.swipe} <span aria-hidden="true">{lang === "ar" ? "←" : "→"}</span></p>
      <div className={s.scroll} tabIndex={0} role="region" aria-label={text.title}>
        <table className={s.table}>
          <thead>
            <tr>
              <th scope="col" className={s.featureCol}>{text.feature}</th>
              {ordered.map((plan) => (
                <th scope="col" key={plan.id} className={isFeaturedPlan(plan.name, display) ? s.featured : undefined}>
                  <span className={s.planName}>{shownPlanName(plan.name, lang, display)}</span>
                  <span className={s.price}>{planFeatures[plan.name]?.custom ? <b>{text.onRequest}</b> : <ComparisonPrice monthlyPrice={plan.monthlyPrice} lang={lang} />}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => row.heading ? (
              <tr key={row.en} className={s.group}><th colSpan={ordered.length + 1} scope="colgroup">{row[lang]}</th></tr>
            ) : (
              <tr key={row.en}>
                <th scope="row" className={s.featureCol}>
                  {row[lang]}
                  {row.channel && CHANNEL_CAPABILITY[row.channel] ? <small className={s.capability}>{CHANNEL_CAPABILITY[row.channel]![lang]}</small> : null}
                </th>
                {ordered.map((plan) => (
                  <td key={plan.id} className={isFeaturedPlan(plan.name, display) ? s.featured : undefined}>
                    <Cell cell={row.channel ? channelCell(row.channel, plan) : row.live ? liveCell(row.live, plan) : row.cells?.[PLAN_ORDER.indexOf(plan.name)] ?? false} lang={lang} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <VatNote lang={lang} compact />
    </details>
  );
}
