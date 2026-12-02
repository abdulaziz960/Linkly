import { requirePlatformAdmin } from "../../../lib/admin-auth";
import { getTenantUsageStats } from "../../../lib/admin-usage";
import { getActivePlans } from "../../../lib/plans";
import { emptyBreakdown } from "../../../lib/storage";
import { allStorageUsage, getStorageCapacities } from "../../../lib/storage-usage";
import { projectChildTenantIds } from "../../../lib/workspaces/store";
import AdminPageHeader from "../AdminPageHeader";
import StorageSection from "./StorageSection";
import UsageView from "./UsageView";
import { guardPage } from "../guard";

export default async function AdminUsagePage({ searchParams }: { searchParams: Promise<{ refresh?: string }> }) {
  const denied = await guardPage(["clients", "tech"]);
  if (denied) return denied;
  const rows = await getTenantUsageStats();
  const [storage, capacities, plans, children, billingAdmin] = await Promise.all([
    allStorageUsage({ refresh: (await searchParams).refresh === "1" }), getStorageCapacities(), getActivePlans(), projectChildTenantIds(), requirePlatformAdmin("billing")
  ]);
  // A project's files count on the account that pays, so it has no line of its own.
  const storageRows = rows.filter((row) => !children.has(row.tenantId)).map((row) => ({ tenantId: row.tenantId, companyName: row.companyName, plan: row.plan, breakdown: storage.usage.get(row.tenantId) ?? emptyBreakdown() }));

  return (
    <>
      <AdminPageHeader
        eyebrow={["الاستخدام", "Usage"]}
        title={["الاستخدام والتكلفة لكل عميل", "Usage and cost per client"]}
        description={[
          "حجم الرسائل واستهلاك الذكاء الاصطناعي وتكلفته لآخر 30 يومًا لكل حساب.",
          "Message volume, AI consumption, and AI cost over the last 30 days, per account."
        ]}
      />
      <UsageView rows={rows} />
      <StorageSection rows={storageRows} plans={plans.map((plan) => plan.name)} capacities={capacities} measuredAt={storage.measuredAt} canEdit={Boolean(billingAdmin)} />
    </>
  );
}

export const metadata = { title: "الاستخدام" };
