import { redirect } from "next/navigation";
import { getCurrentUser } from "../../../lib/auth";
import { emptyBreakdown } from "../../../lib/storage";
import { accountStorageUsage, getStorageCapacities, type StorageCapacities } from "../../../lib/storage-usage";
import { getSubscriptionForTenant } from "../../../lib/subscriptions";
import { getTenantBranding } from "../../../lib/tenant-branding";
import { billingTenantFor } from "../../../lib/workspaces/store";
import StorageClient from "./StorageClient";
import "../billing.css";
import "./storage.css";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "التخزين | Linkly" } };

export default async function StoragePage() {
  const user = await getCurrentUser({ allowExpired: true });
  if (!user) redirect("/login?next=/billing/storage");
  if (user.workspaceRestricted) redirect("/linkly-admin007");
  if (user.role !== "مالك الحساب") redirect(user.subscriptionExpired ? "/billing" : "/dashboard");
  const account = await billingTenantFor(user.tenantId);
  const [subscription, branding, capacities, breakdown] = await Promise.all([
    getSubscriptionForTenant(account),
    getTenantBranding(user.tenantId),
    getStorageCapacities().catch(() => ({} as StorageCapacities)),
    // A failed measurement is said on the page instead of showing a wrong zero.
    accountStorageUsage(account).catch((error) => { console.error("Storage measurement failed", error); return null; })
  ]);
  return <StorageClient branding={branding} breakdown={breakdown ?? emptyBreakdown()} measured={breakdown !== null} capacityGb={subscription ? capacities[subscription.plan] ?? 0 : 0} />;
}
