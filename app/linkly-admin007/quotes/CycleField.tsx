"use client";

import { BILLING_CYCLES, CUSTOM_CYCLE, CYCLE_LABELS, MAX_CUSTOM_MONTHS, isQuoteBillingCycle, quoteMonths, type QuoteBillingCycle } from "../../../lib/quotes/model";

export type CycleChoice = QuoteBillingCycle | typeof CUSTOM_CYCLE;

/** The months a choice stands for (at least one while the number is still being typed). */
export function monthsOf(choice: CycleChoice, custom: string): number {
  return isQuoteBillingCycle(choice) ? quoteMonths({ billingCycle: choice }) : Math.max(1, Math.round(Number(custom) || 1));
}

/** How long the quoted subscription runs: one of the usual periods, or any number of months typed in. */
export default function CycleField({ choice, months, onChoice, onMonths, disabled }: { choice: CycleChoice; months: string; onChoice: (next: CycleChoice) => void; onMonths: (next: string) => void; disabled?: boolean }) {
  return (
    <>
      <label className="ds-field">مدة الاشتراك
        <select className="ds-select" disabled={disabled} value={choice} onChange={(event) => onChoice(event.target.value as CycleChoice)}>
          {BILLING_CYCLES.map((cycle) => <option key={cycle} value={cycle}>{CYCLE_LABELS[cycle]}</option>)}
          <option value={CUSTOM_CYCLE}>مخصص (أحدد عدد الأشهر)</option>
        </select>
      </label>
      {choice === CUSTOM_CYCLE ? (
        <label className="ds-field">عدد الأشهر<input className="ds-input" type="number" min={1} max={MAX_CUSTOM_MONTHS} disabled={disabled} value={months} onChange={(event) => onMonths(event.target.value)} /></label>
      ) : null}
    </>
  );
}
