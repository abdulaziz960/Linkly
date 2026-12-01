"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { ViewKey } from "../types";

export type ViewTab = {
  /** The sidebar view key this tab used to be: kept in the address so old links and reloads land on it. */
  viewKey: ViewKey;
  label: string;
  /** The person's role and plan allow this tab. */
  available: boolean;
  content: ReactNode;
};

/**
 * Former pages as tabs of one. A tab the person's role or package does not include is not shown at all.
 * With a single visible tab there is no tab bar. `note` is shown under the bar when there is one.
 */
export default function ViewTabs({ initialKey, ariaLabel, tabs, note, className = "" }: { initialKey: ViewKey; ariaLabel: string; tabs: ViewTab[]; note?: ReactNode; className?: string }) {
  const available = tabs.filter((tab) => tab.available);
  const pick = (key: string) => (available.find((tab) => tab.viewKey === key) ?? available[0])?.viewKey ?? "";
  const [current, setCurrent] = useState(() => pick(initialKey));

  useEffect(() => {
    setCurrent(pick(initialKey));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey, available.map((tab) => tab.viewKey).join("|")]);

  function choose(tab: ViewTab) {
    setCurrent(tab.viewKey);
    try {
      const params = new URLSearchParams(window.location.search);
      params.set("view", tab.viewKey);
      window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
    } catch {
      // the address is a convenience only
    }
  }

  const active = available.find((tab) => tab.viewKey === current) ?? available[0];
  const showBar = available.length > 1;
  return (
    <>
      {showBar ? (
        <div className={`pipeline-tabs reports-hub-tabs ${className}`.trim()} role="tablist" aria-label={ariaLabel}>
          {available.map((tab) => (
            <button key={tab.viewKey} type="button" role="tab" aria-selected={tab.viewKey === active?.viewKey} onClick={() => choose(tab)}>
              {tab.label}
            </button>
          ))}
        </div>
      ) : null}
      {showBar && note ? note : null}
      {active?.content ?? null}
    </>
  );
}
