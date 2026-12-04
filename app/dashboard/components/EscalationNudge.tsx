"use client";

import { useState } from "react";
import { useLanguage } from "../i18n";

type Props = {
  assignee: string;
  currentUserName: string;
  onNudge: () => Promise<void>;
  onDismiss?: () => Promise<void>;
};

/** What the owner or a supervisor sees on opening an escalated conversation. */
export function EscalationNudge({ assignee, currentUserName, onNudge, onDismiss }: Props) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const unassigned = !assignee || assignee === "بدون موظف";
  const mine = assignee === currentUserName;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); } finally { setBusy(false); }
  }

  return (
    <div className="escalation-nudge">
      <span>⚠️ {unassigned ? t("محادثة مصعّدة وغير مسندة لأحد.", "Escalated and not assigned to anyone.") : t("محادثة مصعّدة: العميل ينتظر الرد.", "Escalated: the customer is waiting for a reply.")}</span>
      <div>
        {!unassigned && !mine ? <button className="btn primary" type="button" disabled={busy} onClick={() => void run(onNudge)}>{t(`تنبيه ${assignee} بالرد`, `Remind ${assignee} to reply`)}</button> : null}
        {onDismiss ? <button className="btn soft" type="button" disabled={busy} onClick={() => void run(onDismiss)}>{t("إزالة من التصعيد", "Remove from escalated")}</button> : null}
      </div>
    </div>
  );
}
