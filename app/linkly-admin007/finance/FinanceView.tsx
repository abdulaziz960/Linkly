"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { changePercent, EXPENSE_SUGGESTIONS, formatSar, MAX_MONTH_NOTE, MAX_NOTE, monthLabel, monthName, parseAmount, shiftMonth, summarize } from "../../../lib/finance-report";
import type { FinanceMonth } from "../../../lib/finance-store";
import { adminRequest, useUnsavedChangesGuard } from "../ds/forms";
import Icon from "../ds/Icon";
import { Button, EmptyState, Section, StatCard } from "../ds/primitives";
import { useToast } from "../ds/Toast";

type Line = { key: string; vendor: string; usage: string; amount: string };
const toLine = (key: string, vendor = "", usage = "", amount = ""): Line => ({ key, vendor, usage, amount });

export default function FinanceView({ data, starting = false }: { data: FinanceMonth; starting?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const counter = useRef(0);
  const fresh = () => `new-${++counter.current}`;
  // A report being started takes the platforms of the last month, with the amounts left to fill in.
  const prefilled = starting && data.expenses.length === 0 && Boolean(data.template);
  const [lines, setLines] = useState<Line[]>(() => data.expenses.length ? data.expenses.map((line) => toLine(line.id, line.vendor, line.usage, String(line.amount)))
    : prefilled ? data.template!.expenses.map((line) => toLine(line.id, line.vendor, line.usage)) : [toLine("first")]);
  const [notes, setNotes] = useState<Record<string, string>>(() => Object.fromEntries(data.rows.map((row) => [row.id, row.note])));
  const [monthNote, setMonthNote] = useState(data.monthNote);
  const [dirty, setDirty] = useState(prefilled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useUnsavedChangesGuard(dirty);

  // The figures follow what is typed, before it is saved.
  const summary = summarize(data.rows, lines.map((line) => ({ amount: parseAmount(line.amount) ?? 0 })));
  const before = monthName(shiftMonth(data.month, -1));
  const delta = (now: number, then: number, goodWhen: "up" | "down") => {
    // Nothing entered yet is not a 100% drop.
    const value = now ? changePercent(now, then) : null;
    return value === null ? null : { value, goodWhen };
  };
  const loss = summary.profit < 0;
  const canCopy = Boolean(data.template) && lines.every((line) => !line.vendor && !line.amount);

  function change(update: () => void) {
    update();
    setDirty(true);
    setError("");
  }
  const edit = (key: string, patch: Partial<Line>) => change(() => setLines((all) => all.map((line) => (line.key === key ? { ...line, ...patch } : line))));

  function leave(to: string) {
    if (dirty && !window.confirm("لديك تعديلات لم تُحفظ. الانتقال يلغيها.")) return;
    router.push(to);
  }
  const pick = (month: string) => leave(`/linkly-admin007/finance?month=${month}`);

  async function save() {
    setBusy(true);
    setError("");
    const result = await adminRequest("/api/admin/finance", { method: "PUT", body: { month: data.month, expenses: lines.map(({ vendor, usage, amount }) => ({ vendor, usage, amount })), paymentNotes: notes, monthNote } });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setDirty(false);
    toast("success", "حُفظ تقرير الشهر");
    router.refresh();
  }

  function openReport(print: boolean) {
    if (dirty) { setError("احفظ التعديلات أولًا حتى تظهر في التقرير."); return; }
    window.open(`/api/admin/finance/report?month=${data.month}${print ? "&print=1" : ""}`, "_blank", "noopener");
  }

  return (
    <>
      <div className="fin-detail">
        <div className="fin-detail-head">
          <h2 className="fin-month-title">تقرير {monthLabel(data.month)}</h2>
          <Button variant="outline" icon="chevronRight" onClick={() => leave("/linkly-admin007/finance")}>كل الشهور</Button>
        </div>
      <div className="fin-bar">
          <label className="fin-month">
            <span>الشهر</span>
            <select className="ds-input" value={data.month} onChange={(event) => pick(event.target.value)}>
              {data.months.map((month) => <option key={month} value={month}>{monthLabel(month)}</option>)}
            </select>
          </label>
          <div className="fin-actions">
            <Button variant="outline" icon="external" onClick={() => openReport(false)}>معاينة التقرير</Button>
            <Button variant="primary" icon="download" onClick={() => openReport(true)}>تنزيل PDF</Button>
          </div>
        </div>

        <div className="fin-stats">
          <StatCard label="المصروفات" value={`${formatSar(summary.expenses)} ر.س`} hint={`${before}: ${formatSar(data.previous.expenses)}`} delta={delta(summary.expenses, data.previous.expenses, "down")} icon="receipt" tone="warning" />
          <StatCard label="الإيرادات المحصلة" value={`${formatSar(summary.collected)} ر.س`} hint={`${summary.operations} عملية · ${summary.clients} عميل`} delta={delta(summary.collected, data.previous.collected, "up")} icon="wallet" tone="info" />
          <StatCard label="ضريبة القيمة المضافة" value={`${formatSar(summary.vat)} ر.س`} hint="ضمن الإيرادات المحصلة" icon="scroll" />
          <StatCard label={loss ? "إجمالي الخسارة" : "إجمالي الربح"} value={<><span dir="ltr">{formatSar(summary.profit)}</span> ر.س</>} hint="الإيرادات − الضريبة − المصروفات" icon={loss ? "trendDown" : "trendUp"} tone={loss ? "danger" : "success"} />
        </div>

        <Section id="revenue" title={`إيرادات ${monthLabel(data.month)}`} description={`المدفوعات المكتملة خلال الشهر، وملاحظاتها لك هنا فقط (التقرير يعرض الإجمالي). إلكتروني: ${formatSar(summary.byKind.electronic)} · تحويل بنكي: ${formatSar(summary.byKind.bank)}${summary.byKind.other ? ` · أخرى: ${formatSar(summary.byKind.other)}` : ""}`}>
          {data.rows.length === 0 ? <EmptyState icon="wallet" title="لا مدفوعات مكتملة في هذا الشهر" description="تظهر هنا تلقائيًا كل دفعة إلكترونية أو تحويل بنكي يتم تأكيده." /> : (
            <div className="ds-table-wrap">
              <table className="ds-table fin-table">
                <thead><tr><th>التاريخ</th><th>العميل</th><th>النوع</th><th>طريقة الدفع</th><th>المبلغ (ر.س)</th><th>ملاحظة</th></tr></thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr key={row.id}>
                      <td data-label="التاريخ"><span dir="ltr">{row.date}</span></td>
                      <td data-label="العميل"><b>{row.companyName}</b></td>
                      <td data-label="النوع">{row.source}</td>
                      <td data-label="طريقة الدفع"><span className="fin-tag" data-kind={row.kind}>{row.method}</span></td>
                      <td data-label="المبلغ"><b dir="ltr">{formatSar(row.total)}</b></td>
                      <td data-label="ملاحظة" className="fin-note"><input className="ds-input" aria-label={`ملاحظة على دفعة ${row.companyName}`} placeholder="أضف ملاحظة" maxLength={MAX_NOTE} value={notes[row.id] ?? ""} onChange={(event) => change(() => setNotes((all) => ({ ...all, [row.id]: event.target.value })))} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section id="expenses" title="المصروفات" description="كل منصة أو اشتراك دفعتم له خلال الشهر، بالريال السعودي."
          actions={canCopy ? <Button variant="outline" icon="refresh" onClick={() => change(() => setLines(data.template!.expenses.map((line) => toLine(fresh(), line.vendor, line.usage))))}>انسخ منصات {monthName(data.template!.month)}</Button> : undefined}>
          <datalist id="fin-vendors">{EXPENSE_SUGGESTIONS.map((name) => <option key={name} value={name} />)}</datalist>
          <div className="fin-expenses">
            {lines.map((line, index) => (
              <div className="fin-expense" key={line.key}>
                <label><span>المنصة</span><input className="ds-input" list="fin-vendors" aria-label={`اسم المنصة ${index + 1}`} maxLength={80} placeholder="مثل Google Cloud" value={line.vendor} onChange={(event) => edit(line.key, { vendor: event.target.value })} /></label>
                <label><span>الاستخدام</span><input className="ds-input" aria-label={`الاستخدام ${index + 1}`} maxLength={160} placeholder="مثل الاستضافة وقاعدة البيانات" value={line.usage} onChange={(event) => edit(line.key, { usage: event.target.value })} /></label>
                <label><span>المبلغ (ر.س)</span><input className="ds-input" dir="ltr" inputMode="decimal" aria-label={`المبلغ ${index + 1}`} placeholder="0.00" value={line.amount} aria-invalid={Boolean(line.amount) && parseAmount(line.amount) === null} onChange={(event) => edit(line.key, { amount: event.target.value })} /></label>
                <button type="button" className="fin-remove" aria-label={`حذف بند ${line.vendor || index + 1}`} onClick={() => change(() => setLines((all) => (all.length > 1 ? all.filter((item) => item.key !== line.key) : [toLine(fresh())])))}><Icon name="trash" size={16} /></button>
              </div>
            ))}
          </div>
          <div className="fin-expenses-foot">
            <Button variant="outline" icon="plus" onClick={() => change(() => setLines((all) => [...all, toLine(fresh())]))}>إضافة مصروف</Button>
            <p>إجمالي المصروفات: <b dir="ltr">{formatSar(summary.expenses)}</b> ر.س</p>
          </div>
        </Section>

        <Section id="month-note" title="ملاحظات الشهر" description="تظهر أسفل التقرير.">
          <textarea className="ds-input fin-textarea" aria-label="ملاحظات الشهر" rows={4} maxLength={MAX_MONTH_NOTE} value={monthNote} onChange={(event) => change(() => setMonthNote(event.target.value))} />
        </Section>

        <div className="fin-save" data-dirty={dirty || error ? "" : undefined}>
          {error ? <p role="alert"><Icon name="alert" size={15} />{error}</p> : <span>{dirty ? "لديك تعديلات لم تُحفظ." : "كل التعديلات محفوظة."}</span>}
          <Button variant="primary" icon="check" loading={busy} disabled={!dirty} onClick={save}>حفظ</Button>
        </div>

      </div>
    </>
  );
}
