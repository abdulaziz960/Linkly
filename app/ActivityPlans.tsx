"use client";

import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import PricingPlanGrid from "./PricingPlanGrid";
import { ACTIVITY_LABELS, BUSINESS_ACTIVITIES, isBusinessActivity, type BusinessActivity } from "../lib/business-activity";
import s from "./ActivityPlans.module.css";

export type ActivitySection = { plans: ComponentProps<typeof PricingPlanGrid>["plans"]; comparison: ReactNode };

/** The pricing section: the visitor picks their kind of business and sees its packages and its comparison table. */
export default function ActivityPlans({ sections, lang }: { sections: Record<BusinessActivity, ActivitySection>; lang: "ar" | "en" }) {
  const [activity, setActivity] = useState<BusinessActivity>(BUSINESS_ACTIVITIES[0]);

  // A link can open a business's packages directly: /pricing?activity=clinic
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("activity");
    if (isBusinessActivity(asked)) setActivity(asked);
  }, []);

  function choose(next: BusinessActivity) {
    setActivity(next);
    const url = new URL(window.location.href);
    url.searchParams.set("activity", next);
    window.history.replaceState(window.history.state, "", url);
  }

  const label = ACTIVITY_LABELS[activity];
  return (
    <>
      <div className={s.picker}>
        <p className={s.ask}>{lang === "ar" ? "اختر نشاطك، وشاهد باقاتك" : "Choose your business to see its plans"}</p>
        <div className={s.types} role="group" aria-label={lang === "ar" ? "نوع النشاط" : "Business type"}>
          {BUSINESS_ACTIVITIES.map((item) => (
            <button key={item} type="button" className={s.type} aria-pressed={item === activity} onClick={() => choose(item)}>{ACTIVITY_LABELS[item][lang]}</button>
          ))}
        </div>
        <p className={s.title} aria-live="polite">{lang === "ar" ? label.plansAr : label.plansEn}</p>
      </div>
      <PricingPlanGrid plans={sections[activity].plans} lang={lang} activity={activity} />
      <div key={activity}>{sections[activity].comparison}</div>
    </>
  );
}
