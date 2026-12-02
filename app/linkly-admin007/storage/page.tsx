import { requirePlatformAdmin } from "../../../lib/admin-auth";
import { getTenantUsageStats } from "../../../lib/admin-usage";
import { getActivePlans } from "../../../lib/plans";
import { emptyBreakdown } from "../../../lib/storage";
import { allStorageUsage, getStorageCapacities } from "../../../lib/storage-usage";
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
  const [storage, capacities, plans, children, billingAdmin] = await Promise.all([
    allStorageUsage({ refresh: (await searchParams).refresh === "1" }), getStorageCapacities(), getActivePlans(), projectChildTenantIds(), requirePlatformAdmin("billing")
  ]);
  // A project's files count on the account that pays, so it has no line of its own.
  const rows = clients.filter((row) => !children.has(row.tenantId)).map((row) => ({ tenantId: row.tenantId, companyName: row.companyName, plan: row.plan, breakdown: storage.usage.get(row.tenantId) ?? emptyBreakdown() }));

  return (
    <>
      <AdminPageHeader
        eyebrow={["التشغيل", "Operations"]}
        title={["مساحة التخزين", "Storage"]}
        description={["كم تأخذ ملفات كل عميل. للعرض والمتابعة فقط، ولا يُمنع أي عميل من الرفع.", "What each client's files take up. For viewing only: no client is stopped from uploading."]}
      />
      <StorageView rows={rows} plans={plans.map((plan) => plan.name)} capacities={capacities} measuredAt={storage.measuredAt} canEdit={Boolean(billingAdmin)} />
    </>
  );
}

export const metadata = { title: "مساحة التخزين" };
