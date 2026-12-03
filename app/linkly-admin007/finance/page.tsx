import { isMonth, monthOf } from "../../../lib/finance-report";
import { loadFinanceMonth } from "../../../lib/finance-store";
import AdminPageHeader from "../AdminPageHeader";
import { guardPage } from "../guard";
import FinanceOverview from "./FinanceOverview";
import FinanceView from "./FinanceView";
import "./finance.css";

export const dynamic = "force-dynamic";

export default async function AdminFinancePage({ searchParams }: { searchParams: Promise<{ month?: string; new?: string }> }) {
  const denied = await guardPage("billing");
  if (denied) return denied;
  const query = await searchParams;
  const now = monthOf(new Date());
  // Without a month the page lists them all; with one it opens that month's report.
  const open = isMonth(query.month) && query.month <= now ? query.month : null;
  const data = await loadFinanceMonth(open ?? now);

  return (
    <>
      <AdminPageHeader
        eyebrow={["الإيرادات", "Revenue"]}
        title={["التقارير المالية", "Financial reports"]}
        description={["إيرادات كل شهر من المدفوعات المكتملة، ومصروفات المنصة التي تدخلها، وإجمالي الربح، مع تقرير PDF.", "Each month's completed payments against the platform's expenses, the total profit, and a PDF report."]}
      />
      {open ? <FinanceView key={data.month} data={data} starting={query.new === "1"} /> : <FinanceOverview data={data} />}
    </>
  );
}

export const metadata = { title: "التقارير المالية" };
