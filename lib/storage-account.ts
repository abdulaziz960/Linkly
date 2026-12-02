import { isSallaBilled } from "./salla-billing";
import { isShopifyBilled } from "./shopify-billing";
import { effectiveCapacityGb, type StorageBreakdown } from "./storage";
import { getStorageAddon, storageSale, type StorageAddon, type StorageSale } from "./storage-addon";
import { accountStorageUsage, getStorageCapacities, type StorageCapacities } from "./storage-usage";
import { getSubscriptionForTenant } from "./subscriptions";

export type AccountStorage = { breakdown: StorageBreakdown; planGb: number; addon: StorageAddon; capacityGb: number; renewalAt: string };

/** What one account uses and has: its files, its package's size and the extra it rents. */
export async function accountStorage(accountId: string): Promise<AccountStorage> {
  const [subscription, capacities, breakdown, addon] = await Promise.all([
    getSubscriptionForTenant(accountId),
    getStorageCapacities().catch(() => ({} as StorageCapacities)),
    accountStorageUsage(accountId),
    getStorageAddon(accountId)
  ]);
  const planGb = subscription ? capacities[subscription.plan] ?? 0 : 0;
  return { breakdown, planGb, addon, capacityGb: effectiveCapacityGb(planGb, addon.entitledGb), renewalAt: subscription?.renewalAt ?? "" };
}

/** The terms of adding storage, or nothing. Accounts billed by Shopify or Salla have no renewal of ours to add it to. */
export async function accountStorageSale(accountId: string): Promise<StorageSale | null> {
  if (await isShopifyBilled(accountId) || await isSallaBilled(accountId)) return null;
  return storageSale(accountId);
}
