"use client";

import { useState } from "react";
import { useLanguage } from "../i18n";
import { formatDateTime } from "../../../lib/time";

export type UnreachableData = { count: number; numbers: Array<{ phone: string; name: string; failedAt: string }> };

/** Valid numbers that earlier campaigns found not to be on WhatsApp: left out of this one unless the sender says otherwise. */
export default function UnreachableNumbers({ data, exclude, onExcludeChange }: { data: UnreachableData; exclude: boolean; onExcludeChange: (exclude: boolean) => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const num = (value: number) => value.toLocaleString("en-US");

  function download() {
    const lines = [[t("الرقم", "Number"), t("الاسم", "Name"), t("آخر محاولة", "Last attempt")].join(","), ...data.numbers.map((row) => [row.phone, `"${row.name.replace(/"/g, '""')}"`, row.failedAt.slice(0, 10)].join(","))];
    const url = URL.createObjectURL(new Blob([`﻿${lines.join("\n")}`], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = "not-on-whatsapp.csv"; anchor.click(); URL.revokeObjectURL(url);
  }

  return (
    <div className="unreachable-numbers" role="status">
      <b>⚠️ {t(`${num(data.count)} رقم سبق أن فشل لأنه غالبًا ما عليه واتساب`, `${num(data.count)} numbers failed before, most likely not on WhatsApp`)}</b>
      <label className="unreachable-check">
        <input type="checkbox" checked={exclude} onChange={(event) => onExcludeChange(event.target.checked)} />
        <span>{t("استثنِها من هذه الحملة حتى لا تُرسل على الفاضي (موصى به)", "Leave them out of this campaign so nothing is wasted (recommended)")}</span>
      </label>
      <small>{t("يعتمد على نتائج حملاتك السابقة. واتساب لا يتيح فحص رقم جديد قبل أول إرسال.", "Based on your earlier campaigns. WhatsApp offers no way to check a new number before the first send.")}</small>
      <div className="numbers-actions">
        <button className="btn soft" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t("إخفاء الأرقام", "Hide numbers") : t("عرض الأرقام", "Show numbers")}</button>
        <button className="btn soft" type="button" onClick={download}>{t("تنزيلها", "Download")}</button>
      </div>
      {open ? (
        <div className="table-wrap numbers-table">
          <table>
            <thead><tr><th>{t("الرقم", "Number")}</th><th>{t("الاسم", "Name")}</th><th>{t("آخر محاولة", "Last attempt")}</th></tr></thead>
            <tbody>{data.numbers.map((row) => <tr key={row.phone}><td dir="ltr">{row.phone}</td><td>{row.name || "—"}</td><td>{formatDateTime(row.failedAt)}</td></tr>)}</tbody>
          </table>
          {data.count > data.numbers.length ? <p className="muted-copy">{t(`يعرض أول ${num(data.numbers.length)} من ${num(data.count)}.`, `Showing the first ${num(data.numbers.length)} of ${num(data.count)}.`)}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
