import { redirect } from "next/navigation";
import { getCurrentUser } from "../../../lib/auth";
import { isTaxCustomerTenant } from "../../../lib/charge-amount";
import { accountStorage, accountStorageSale } from "../../../lib/storage-account";
import { getTenantBranding } from "../../../lib/tenant-branding";
import { billingTenantFor } from "../../../lib/workspaces/store";
import StorageClient from "./StorageClient";
import "../billing.css";
import "./storage.css";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "التخزين | Linkly" } };

export default async function StoragePage({ searchParams }: { searchParams: Promise<{ bought?: string }> }) {
  const user = await getCurrentUser({ allowExpired: true });
  if (!user) redirect("/login?next=/billing/storage");
  if (user.workspaceRestricted) redirect("/linkly-admin007");
  if (user.role !== "مالك الحساب") redirect(user.subscriptionExpired ? "/billing" : "/dashboard");
  const account = await billingTenantFor(user.tenantId);
  const [branding, storage, sale, taxed] = await Promise.all([
    getTenantBranding(user.tenantId),
    // A failed measurement is said on the page instead of showing a wrong zero.
    accountStorage(account).catch((error) => { console.error("Storage measurement failed", error); return null; }),
    accountStorageSale(account).catch(() => null),
    isTaxCustomerTenant(account)
  ]);
  return <StorageClient branding={branding} storage={storage} sale={sale} taxed={taxed} bought={(await searchParams).bought === "1"} />;
}
