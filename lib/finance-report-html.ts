import { changePercent, daysInMonth, formatSar, monthLabel, monthName, reportFileName, shiftMonth } from "./finance-report";
import type { FinanceMonth } from "./finance-store";

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const money = (value: number) => `<span class="num" dir="ltr">${formatSar(value)}</span>`;
const riyals = (value: number) => `${money(value)} ريال`;
const count = (n: number, one: string, two: string, few: string, many: string) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);

const SOURCE_LABELS: Record<string, string> = { "اشتراك": "الاشتراكات", "شحن رسائل حملات": "شحن رسائل الحملات", "مساحة تخزين": "مساحة التخزين" };

/**
 * The monthly report as a one-page executive summary: totals, collections in a few lines, what was paid to run the
 * platform, the result and the month's notes. A self-contained A4 print page - the browser's "save as PDF" shapes the
 * Arabic properly and offers the page title as the file name.
 */
export function buildFinanceReportHtml(data: FinanceMonth, options: { generatedAt: Date; autoPrint: boolean }): string {
  const { month, expenses, summary, previous } = data;
  const open = month === data.currentMonth;
  const loss = summary.profit < 0;
  const before = monthName(shiftMonth(month, -1));
  const change = changePercent(summary.collected, previous.collected);
  const compared = change === null ? "" : change === 0 ? `، والإيرادات مساوية لـ${before}` : `، والإيرادات ${change > 0 ? "أعلى" : "أقل"} بنسبة <span class="num" dir="ltr">${Math.abs(change).toFixed(1)}%</span> من ${before}`;
  const operations = summary.operations
    ? `${count(summary.operations, "عملية واحدة", "عمليتان", "عمليات", "عملية")} من ${count(summary.clients, "عميل واحد", "عميلين", "عملاء", "عميلًا")}${compared}.`
    : `لا توجد مدفوعات مكتملة في هذا الشهر${compared}.`;
  const sources = summary.bySource.map((item) => `${escapeHtml(SOURCE_LABELS[item.source] ?? item.source)} ${riyals(item.total)}`).join("، و");
  const kinds = ([["الدفع الإلكتروني", summary.byKind.electronic], ["التحويل البنكي", summary.byKind.bank], ["الطرق الأخرى", summary.byKind.other]] as const)
    .filter(([, total]) => total > 0).map(([label, total]) => `${label} ${riyals(total)}`).join("، و");

  const expenseTable = expenses.length
    ? `<div class="box"><table><thead><tr><th>الخدمة</th><th>الاستخدام</th><th class="end">المبلغ</th></tr></thead><tbody>${expenses.map((line) => `<tr><td class="vendor">${escapeHtml(line.vendor)}</td><td>${escapeHtml(line.usage)}</td><td class="end">${money(line.amount)}</td></tr>`).join("")}</tbody><tfoot><tr><td colspan="2">الإجمالي</td><td class="end">${money(summary.expenses)}</td></tr></tfoot></table></div>`
    : `<p class="faint">لم تُسجّل مصروفات لهذا الشهر.</p>`;

  // Only the platform's own subscriptions are itemised: clients appear as totals, never by name or payment.
  const notes = data.monthNote.split("\n").map((line) => line.trim()).filter(Boolean).map(escapeHtml);
  const dense = expenses.length + notes.length > 11;
  const generated = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "long" }).format(options.generatedAt);

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(reportFileName(month))}</title><style>
:root{color-scheme:light;--ink:#06302f;--muted:#5d7371;--line:#dfecea;--blue:#00a8ff;--green:#00e8a8;--teal:#0f7f76;--paper:#fbfdfd}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;background:#e6eeed;color:var(--ink);font-family:"IBM Plex Sans Arabic","Noto Sans Arabic",Tahoma,Arial,sans-serif;font-size:13px;line-height:1.65}
.bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:10px 24px;background:var(--ink);color:#fff}
.bar button{border:0;border-radius:10px;padding:9px 18px;font:inherit;font-weight:700;background:linear-gradient(90deg,var(--green),var(--blue));color:var(--ink);cursor:pointer}
.sheet{position:relative;width:794px;max-width:100%;min-height:1120px;margin:18px auto;background:var(--paper);box-shadow:0 10px 40px rgba(6,48,47,.14);padding:36px 52px 22px;display:flex;flex-direction:column}
.stripe{position:absolute;inset:0 0 auto 0;height:11px;display:flex;direction:ltr}.stripe i:first-child{width:34%;background:linear-gradient(90deg,var(--blue),var(--green))}.stripe i:last-child{flex:1;background:var(--ink)}
.brand{display:flex;align-items:center;gap:10px;direction:ltr;justify-content:flex-end}.brand img{width:58px;height:auto}.brand b{font-size:25px;letter-spacing:-.4px}
h1{margin:6px 0 0;font-size:31px;line-height:1.4}
.heading{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap}.sub{margin:0;color:var(--muted)}
.pill{border-radius:99px;padding:3px 26px;font-weight:700;font-size:12px;background:#e8f2f1;border:1px solid var(--line);color:var(--teal);white-space:nowrap}.pill.open{background:#fff4dd;border-color:#f6e2b4;color:#8a5a00}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:11px;margin:14px 0 4px}
.card{border-radius:14px;padding:11px 14px 7px;border:1px solid var(--line);background:#fff;border-top:4px solid var(--blue)}.card>span{display:block;font-size:12px;font-weight:700;color:var(--muted)}.card>strong{display:block;font-size:24px;line-height:1.55;text-align:start}
.card.out{border-top-color:#f6a23c}.card.tax{border-top-color:#8b7cf6}.card.net{background:var(--ink);border-color:var(--ink);border-top-color:var(--green);color:#fff}.card.net>span{color:#cfe6e2}.card.net>strong{color:var(--green)}.card.net.loss>strong{color:#ff9d93}
h2{margin:10px 0 2px;font-size:17px;break-after:avoid}p{margin:0 0 3px}.faint{color:var(--muted);font-size:12px}
.box{background:#fff;border:1px solid var(--line);border-radius:14px;padding:5px 18px 8px;margin-top:6px}
table{width:100%;border-collapse:collapse;font-size:12.5px}th{text-align:start;padding:7px 0 5px;border-bottom:1px solid var(--line)}td{padding:3.5px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere;vertical-align:top}tr{break-inside:avoid}
th+th,td+td{padding-inline-start:12px}.vendor{color:var(--teal);font-weight:800;width:27%}th.end,td.end{text-align:end;white-space:nowrap;font-weight:700;width:1%}
tfoot td{border-bottom:0;font-weight:800;padding-top:7px}
.num{font-variant-numeric:tabular-nums;unicode-bidi:isolate}
.result{font-weight:800;font-size:14px}.result .num{color:${loss ? "#b42318" : "var(--teal)"}}
ul{margin:0;padding:0;list-style:none}li{break-inside:avoid}li:before{content:"•";color:var(--teal);font-weight:800;margin-inline-end:7px}
.basis{margin-top:14px;background:#eef6f5;border:1px solid var(--line);border-radius:14px;padding:8px 20px;font-size:11.5px;break-inside:avoid}.basis b{display:block;font-size:12.5px}
.meta{display:flex;justify-content:space-between;gap:12px;margin-top:auto;padding:12px 0 0;font-size:11.5px;color:var(--muted)}.meta a{color:var(--teal);font-weight:700;text-decoration:none}
@media (max-width:640px){.sheet{padding:36px 18px 20px;min-height:0}.cards{grid-template-columns:1fr 1fr}h1{font-size:24px}}
@media print{body{background:var(--paper)}.bar{display:none}.sheet{width:auto;margin:0;box-shadow:none;min-height:296mm;padding:36px 52px 22px}.sheet.dense{zoom:.84;min-height:352mm}.cards{grid-template-columns:repeat(4,1fr)}@page{size:A4;margin:0}}
</style></head><body>
<div class="bar"><span>للحفظ كملف PDF: اضغط الزر ثم اختر «حفظ بصيغة PDF». اسم الملف: ${escapeHtml(reportFileName(month))}</span><button type="button" onclick="window.print()">تنزيل PDF</button></div>
<main class="sheet${dense ? " dense" : ""}"><div class="stripe"><i></i><i></i></div>
<div class="brand"><img src="/assets/linkly-logo.png" alt=""><b>Linkly</b></div>
<h1>التقرير المالي التنفيذي</h1>
<div class="heading"><p class="sub">${escapeHtml(monthLabel(month))} | 1 إلى ${daysInMonth(month)} ${escapeHtml(monthName(month))} | جميع المبالغ بالريال السعودي</p><span class="pill${open ? " open" : ""}">${open ? "الشهر لم ينتهِ بعد" : "تقرير الشهر"}</span></div>
<section class="cards">
<div class="card out"><span>مصروفات التشغيل</span><strong>${money(summary.expenses)}</strong></div>
<div class="card"><span>إجمالي الإيرادات</span><strong>${money(summary.collected)}</strong></div>
<div class="card tax"><span>ضريبة القيمة المضافة</span><strong>${money(summary.vat)}</strong></div>
<div class="card net${loss ? " loss" : ""}"><span>${loss ? "إجمالي الخسارة" : "إجمالي الربح"}</span><strong>${money(summary.profit)}</strong></div>
</section>
<h2>الإيرادات</h2>
<p>${operations}</p>
${sources ? `<p>${sources}.</p>` : ""}
${kinds ? `<p class="faint">${kinds}.</p>` : ""}
<h2>اشتراكات المنصة ومصروفاتها</h2>
${expenseTable}
<h2>نتيجة الشهر</h2>
<p>الإيرادات ${riyals(summary.collected)}، منها ضريبة القيمة المضافة ${riyals(summary.vat)}.</p>
<p>مصروفات التشغيل ${riyals(summary.expenses)}.</p>
<p class="result">${loss ? "إجمالي الخسارة" : "إجمالي الربح"} ${riyals(summary.profit)} بعد خصم الضريبة ومصروفات التشغيل.</p>
${notes.length ? `<h2>ملاحظات الشهر</h2><ul>${notes.map((note) => `<li>${note}</li>`).join("")}</ul>` : ""}
<div class="basis"><b>أساس التقرير</b>الإيرادات حسب المدفوعات المكتملة في منصة لنكلي بتاريخ إتمامها، دون عمليات الاختبار. المصروفات حسب ما أدخله فريق لنكلي. النتيجة تقدير تشغيلي وليست قائمة مالية مدققة.</div>
<div class="meta"><a href="/linkly-admin007/finance?month=${month}">التقارير المالية في لنكلي</a><span>${escapeHtml(generated)}</span></div>
</main>
${options.autoPrint ? `<script>window.addEventListener("load",function(){setTimeout(function(){window.print()},300)})</script>` : ""}
</body></html>`;
}
