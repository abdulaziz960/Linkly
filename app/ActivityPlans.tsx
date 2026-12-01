"use client";

import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import PricingPlanGrid from "./PricingPlanGrid";
import type { BusinessActivity } from "../lib/business-activity";
import s from "./ActivityPlans.module.css";

export type ActivitySection = { plans: ComponentProps<typeof PricingPlanGrid>["plans"]; comparison: ReactNode };

/** The pricing section: the visitor picks their kind of business and sees its packages and its comparison table. */
export default function ActivityPlans({ activities, sections, lang }: { activities: Array<{ key: BusinessActivity; label: string; title: string }>; sections: Record<BusinessActivity, ActivitySection>; lang: "ar" | "en" }) {
  const [chosen, setActivity] = useState<BusinessActivity>(activities[0]!.key);
  const current = activities.find((item) => item.key === chosen) ?? activities[0]!;
  const activity = current.key;

  // A link can open a business's packages directly: /pricing?activity=clinic
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("activity");
    const match = activities.find((item) => item.key === asked);
    if (match) setActivity(match.key);
    // The list is the server's and does not change while the page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function choose(next: BusinessActivity) {
    setActivity(next);
    const url = new URL(window.location.href);
    url.searchParams.set("activity", next);
    window.history.replaceState(window.history.state, "", url);
  }

  return (
    <>
      <div className={s.picker}>
        <p className={s.ask}>{lang === "ar" ? "اختر نشاطك، وشاهد باقاتك" : "Choose your business to see its plans"}</p>
        <div className={s.types} role="group" aria-label={lang === "ar" ? "نوع النشاط" : "Business type"}>
          {activities.map((item) => (
            <button key={item.key} type="button" className={s.type} aria-pressed={item.key === activity} onClick={() => choose(item.key)}>{item.label}</button>
          ))}
        </div>
        <p className={s.title} aria-live="polite">{current.title}</p>
      </div>
      <PricingPlanGrid plans={sections[activity].plans} lang={lang} activity={activity} />
      <div key={activity}>{sections[activity].comparison}</div>
    </>
  );
}
