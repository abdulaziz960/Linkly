import { requirePlatformAdmin } from "../../../lib/admin-auth";
import { getTenantUsageStats } from "../../../lib/admin-usage";
import { getActivePlans } from "../../../lib/plans";
import { emptyBreakdown } from "../../../lib/storage";
import { allStorageAddons } from "../../../lib/storage-addon";
import { allStorageUsage, getGbPrice, getStorageCapacities } from "../../../lib/storage-usage";
import { projectChildTenantIds } from "../../../lib/workspaces/store";
import AdminPageHeader from "../AdminPageHeader";
import { guardPage } from "../guard";
import StorageView from "./StorageView";
import "./storage.css";

export const dynamic = "force-dynamic";

export default async function AdminStoragePage({ searchParams }: { searchParams: Promise<{ refresh?: string }> }) {
  const denied = await guardPage(["clients", "tech"]);
  if (denied) return denied;
  const clients = await getTenantUsageStats();
  const [storage, capacities, plans, children, billingAdmin, extra, gbPrice] = await Promise.all([
    allStorageUsage({ refresh: (await searchParams).refresh === "1" }), getStorageCapacities(), getActivePlans(), projectChildTenantIds(), requirePlatformAdmin("billing"), allStorageAddons(), getGbPrice()
  ]);
  // A project's files count on the account that pays, so it has no line of its own.
  const rows = clients.filter((row) => !children.has(row.tenantId)).map((row) => ({ tenantId: row.tenantId, companyName: row.companyName, plan: row.plan, breakdown: storage.usage.get(row.tenantId) ?? emptyBreakdown(), extraGb: extra.get(row.tenantId)?.entitledGb ?? 0, extraMonthly: extra.get(row.tenantId)?.monthlySar ?? 0 }));

  return (
    <>
      <AdminPageHeader
        eyebrow={["التشغيل", "Operations"]}
        title={["مساحة التخزين", "Storage"]}
        description={["كم تأخذ ملفات كل عميل. للمتابعة وبيع مساحة إضافية، ولا يُمنع أي عميل من الرفع.", "What each client's files take up. For follow-up and selling extra storage: no client is stopped from uploading."]}
      />
      <StorageView rows={rows} plans={plans.map((plan) => plan.name)} capacities={capacities} measuredAt={storage.measuredAt} canEdit={Boolean(billingAdmin)} gbPrice={gbPrice} />
    </>
  );
}

export const metadata = { title: "مساحة التخزين" };
