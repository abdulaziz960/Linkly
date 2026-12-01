"use client";

import { useState } from "react";
import { WEEKDAY_NAMES, meetingDateLabel } from "../../lib/meeting-schedule";
import s from "./meeting.module.css";

type Lang = "ar" | "en";

const copy = {
  ar: { label: "اختر اليوم", previous: "الشهر السابق", next: "الشهر التالي", unavailable: "غير متاح" },
  en: { label: "Choose a day", previous: "Previous month", next: "Next month", unavailable: "not available" }
} as const;

/** Column headings, Sunday first; Arabic day names are too long for a phone, so they lose "ال". */
const heading = (day: number, lang: Lang) => (lang === "ar" ? WEEKDAY_NAMES.ar[day].replace(/^ال/, "") : WEEKDAY_NAMES.en[day].slice(0, 3));

function shiftMonth(month: string, by: number) {
  const value = new Date(`${month}-01T00:00:00Z`);
  value.setUTCMonth(value.getUTCMonth() + by);
  return value.toISOString().slice(0, 7);
}

/** A month calendar on which only the days with an open meeting time can be picked. */
export default function MeetingCalendar({ dates, selected, onSelect, lang }: { dates: string[]; selected: string; onSelect: (date: string) => void; lang: Lang }) {
  const text = copy[lang];
  const first = (dates[0] ?? selected).slice(0, 7);
  const last = (dates[dates.length - 1] ?? selected).slice(0, 7);
  const [shown, setShown] = useState(selected.slice(0, 7) || first);
  // The open days change after a refused booking: never leave the visitor on a month with nothing in range.
  const month = shown < first ? first : shown > last ? last : shown;
  const start = new Date(`${month}-01T00:00:00Z`);
  const blanks = start.getUTCDay();
  const count = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  const title = new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(start);
  const open = new Set(dates);

  return (
    <div className={s.calendar} role="group" aria-label={text.label}>
      <div className={s.monthBar}>
        <button type="button" aria-label={text.previous} disabled={month <= first} onClick={() => setShown(shiftMonth(month, -1))}><span aria-hidden="true">{lang === "ar" ? "›" : "‹"}</span></button>
        <strong aria-live="polite">{title}</strong>
        <button type="button" aria-label={text.next} disabled={month >= last} onClick={() => setShown(shiftMonth(month, 1))}><span aria-hidden="true">{lang === "ar" ? "‹" : "›"}</span></button>
      </div>
      <div className={s.grid}>
        {Array.from({ length: 7 }, (_, day) => <span key={`head-${day}`} className={s.weekday} aria-hidden="true">{heading(day, lang)}</span>)}
        {Array.from({ length: blanks }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
        {Array.from({ length: count }, (_, index) => {
          const date = `${month}-${String(index + 1).padStart(2, "0")}`;
          const available = open.has(date);
          return (
            <button
              key={date}
              type="button"
              className={s.cell}
              data-date={date}
              disabled={!available}
              aria-pressed={available ? date === selected : undefined}
              aria-label={available ? meetingDateLabel(date, lang) : `${meetingDateLabel(date, lang)} (${text.unavailable})`}
              onClick={() => onSelect(date)}
            >{index + 1}</button>
          );
        })}
      </div>
    </div>
  );
}
