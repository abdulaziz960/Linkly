import { visitPeriod } from "../../../lib/visits";
import { loadVisitorsNow, loadVisitReport } from "../../../lib/visit-store";
import AdminPageHeader from "../AdminPageHeader";
import { guardPage } from "../guard";
import AnalyticsView from "./AnalyticsView";
import VisitorsNow from "./VisitorsNow";
import "./analytics.css";

export const dynamic = "force-dynamic";

export default async function AdminAnalyticsPage({ searchParams }: { searchParams: Promise<{ range?: string; day?: string; from?: string; to?: string }> }) {
  const denied = await guardPage(["content", "tech"]);
  if (denied) return denied;
  const now = new Date();
  const report = await loadVisitReport(visitPeriod(await searchParams, now), now);
  const visitorsNow = await loadVisitorsNow(now);

  return (
    <>
      <AdminPageHeader
        eyebrow={["الموقع", "Website"]}
        title={["التحليلات", "Analytics"]}
        description={["زيارات موقع لنكلي: كم زيارة، من أي مدينة، وأي الصفحات والأجهزة.", "Visits to the Linkly website: how many, from which cities, and on which pages and devices."]}
      />
      <VisitorsNow initial={visitorsNow} />
      <AnalyticsView report={report} />
    </>
  );
}

export const metadata = { title: "التحليلات" };
