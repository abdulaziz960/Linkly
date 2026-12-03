import { isMonth, monthOf } from "../../../lib/finance-report";
import { loadFinanceMonth } from "../../../lib/finance-store";
import AdminPageHeader from "../AdminPageHeader";
import { guardPage } from "../guard";
import FinanceView from "./FinanceView";
import "./finance.css";

export const dynamic = "force-dynamic";

export default async function AdminFinancePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const denied = await guardPage("billing");
  if (denied) return denied;
  const asked = (await searchParams).month;
  const now = monthOf(new Date());
  const data = await loadFinanceMonth(isMonth(asked) && asked <= now ? asked : now);

  return (
    <>
      <AdminPageHeader
        eyebrow={["الإيرادات", "Revenue"]}
        title={["التقارير المالية", "Financial reports"]}
        description={["إيرادات كل شهر من المدفوعات المكتملة، ومصروفات المنصة التي تدخلها، وصافي الربح، مع تقرير PDF.", "Each month's completed payments against the platform's expenses, the net profit, and a PDF report."]}
      />
      <FinanceView key={data.month} data={data} />
    </>
  );
}

export const metadata = { title: "التقارير المالية" };
