import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { cachedFor, invalidateShortCache, SHORT_CACHE_TTL_MS } from "./short-cache";
import { isBusinessActivity, type BusinessActivity } from "./business-activity";

/**
 * The kind of business a workspace is, or null when none was recorded. If it cannot be read the workspace is treated
 * as having none, so a failure never takes anything away from a customer.
 */
export async function getTenantActivity(tenantId: string): Promise<BusinessActivity | null> {
  try {
    await ensureSchema();
    // Read by every plan check, so shared for a few seconds; setTenantActivity drops it at once.
    return await cachedFor(`activity:${tenantId}`, SHORT_CACHE_TTL_MS, async () => {
      const row = await prisma.tenantActivity.findUnique({ where: { tenantId }, select: { activity: true } });
      return isBusinessActivity(row?.activity) ? row.activity : null;
    });
  } catch (error) {
    console.error("[tenant-activity] could not read the activity", error);
    return null;
  }
}

export async function setTenantActivity(tenantId: string, activity: BusinessActivity | null, updatedBy: string) {
  await ensureSchema();
  if (!activity) {
    await prisma.tenantActivity.deleteMany({ where: { tenantId } });
  } else {
    const updatedAt = new Date().toISOString();
    await prisma.tenantActivity.upsert({
      where: { tenantId },
      create: { tenantId, activity, updatedAt, updatedBy },
      update: { activity, updatedAt, updatedBy }
    });
  }
  invalidateShortCache(`activity:${tenantId}`);
}
