import { prisma } from "./prisma";
import {
  REAL_ESTATE_PROJECTS_VIEW,
  SMALL_ORG_PLAN,
  buildPlanAccess,
  type CatalogExtra,
  isAdEventsAllowed,
  isStoreIntegrationAllowed,
  isWhatsAppApiNumberAllowed,
  type StoreName,
  isViewLockedForPlan,
  limitReachedMessage,
  planLimit,
  upgradeMessageForAdEvents,
  upgradeMessageForStoreIntegration,
  type AdEventPlatform,
  type PlanAccessData,
  type PlanLimitKind
} from "./plan-access";
import { getTenantGrants } from "./plan-grants";
import { activityUpgradeTarget, whatsappApiNumberPlan } from "./business-activity";
import { getTenantSubscriptionRow } from "./tenant-subscription-row";
import type { ViewKey } from "../app/dashboard/types";

/**
 * A tenant with no subscription row or an unknown plan name stays open (same
 * fail-open rule as lib/plan-channel-access.ts) - a data inconsistency must
 * never lock a paying customer out.
 */
export async function getTenantTrialState(tenantId: string): Promise<boolean> {
  return (await getTenantSubscriptionRow(tenantId))?.status === "تجربة";
}

export async function getTenantPlanName(tenantId: string): Promise<string | null> {
  return (await getTenantSubscriptionRow(tenantId))?.plan ?? null;
}

export async function isViewLockedForTenant(tenantId: string, view: ViewKey): Promise<boolean> {
  // The grants and the plan are independent lookups: run them together.
  const [grants, planName] = await Promise.all([getTenantGrants(tenantId), getTenantPlanName(tenantId)]);
  if (view === REAL_ESTATE_PROJECTS_VIEW && !grants.views.includes(REAL_ESTATE_PROJECTS_VIEW)) return true;
  if (!isViewLockedForPlan(planName, view)) return false;
  // Locked by the plan - unless the platform team unlocked this page for this workspace.
  return !grants.views.includes(view);
}

export async function getPlanAccessForTenant(tenantId: string): Promise<PlanAccessData> {
  const planName = await getTenantPlanName(tenantId);
  const plan = planName ? await prisma.plan.findUnique({ where: { name: planName }, select: { allowedChannels: true } }) : null;
  return buildPlanAccess(planName, plan?.allowedChannels, await getTenantTrialState(tenantId), await getTenantGrants(tenantId));
}

export class PlanLimitError extends Error {}

async function countFor(tenantId: string, kind: PlanLimitKind): Promise<number> {
  if (kind === "doctors") return (await (await import("./clinic")).listDoctors(tenantId)).length;
  if (kind === "clinicBranches") return (await (await import("./clinic")).listClinicBranches(tenantId)).length;
  if (kind === "projects") return (await (await import("./crm-projects")).listProjects(tenantId)).length;
  if (kind === "cars") return (await import("./car-order-form")).countFormCars(tenantId);
  if (kind === "teams") return prisma.team.count({ where: { tenantId } });
  if (kind === "branches") return prisma.branch.count({ where: { tenantId } });
  if (kind === "products") return prisma.product.count({ where: { tenantId } });
  return prisma.knowledgeBaseEntry.count({ where: { tenantId } });
}

/** Throws PlanLimitError (with a customer-facing message) when adding `adding` more would go past the plan's cap. */
export async function assertWithinPlanLimit(tenantId: string, kind: PlanLimitKind, adding = 1): Promise<void> {
  const grants = await getTenantGrants(tenantId);
  const limit = planLimit(await getTenantPlanName(tenantId), kind, grants);
  if (limit === null) return;
  if ((await countFor(tenantId, kind)) + adding > limit) {
    const target = grants.activity ? activityUpgradeTarget(grants.activity, kind, limit) ?? undefined : undefined;
    throw new PlanLimitError(limitReachedMessage(kind, limit, target));
  }
}

/** The limit message when the workspace may not add another of this thing, else null (for routes that answer with it). */
export async function planLimitBlockedMessage(tenantId: string, kind: PlanLimitKind): Promise<string | null> {
  try {
    await assertWithinPlanLimit(tenantId, kind);
    return null;
  } catch (error) {
    if (error instanceof PlanLimitError) return error.message;
    throw error;
  }
}

const EXTRA_LABELS: Record<CatalogExtra, string> = { loyalty: "برنامج الولاء", dailyClosing: "إقفال اليوم وورديات الكاشير", leadStats: "إحصائيات العملاء المحتملين والمواعيد", whatsappApiNumber: "ربط واتساب برقم على API" };

/** An upgrade message when the package does not include this part of a section, else null. */
export async function catalogExtraBlockedMessage(tenantId: string, extra: CatalogExtra): Promise<string | null> {
  const grants = await getTenantGrants(tenantId);
  return grants.blocked?.includes(extra) ? `${EXTRA_LABELS[extra]} متاح بدءًا من ${SMALL_ORG_PLAN}. رقِّ باقتك للاستمتاع بالمزايا.` : null;
}

/**
 * An upgrade message when the workspace's plan does not include sending events to this ad platform, else null.
 * `alreadyConfigured` keeps a workspace that set it up before the plan limit working (it just cannot add new ones).
 */
export async function adEventsBlockedMessage(tenantId: string, platform: AdEventPlatform, alreadyConfigured = false): Promise<string | null> {
  if (alreadyConfigured) return null;
  const allowed = isAdEventsAllowed(await getTenantPlanName(tenantId), platform, await getTenantGrants(tenantId));
  return allowed ? null : upgradeMessageForAdEvents(platform);
}

/** An upgrade message when the plan does not include linking an online store, else null. */
export async function storeIntegrationBlockedMessage(tenantId: string, store: StoreName = "zid"): Promise<string | null> {
  const allowed = isStoreIntegrationAllowed(await getTenantPlanName(tenantId), await getTenantGrants(tenantId), store);
  return allowed ? null : upgradeMessageForStoreIntegration();
}

/** An upgrade message when the package connects WhatsApp through the Business app only, else null. */
export async function whatsappApiNumberBlockedMessage(tenantId: string): Promise<string | null> {
  const [grants, planName] = await Promise.all([getTenantGrants(tenantId), getTenantPlanName(tenantId)]);
  if (isWhatsAppApiNumberAllowed(planName, grants)) return null;
  return `ربط رقم جديد على API متاح بدءًا من ${whatsappApiNumberPlan(grants.activity)}. رقِّ باقتك، أو اربط رقمك من تطبيق واتساب للأعمال.`;
}
