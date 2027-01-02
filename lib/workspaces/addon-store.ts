import { getExtraPrices } from "../extras-price-store";
import { prisma } from "../prisma";
import { ensureWorkspacesSchema } from "./schema";
import { FIRST_PROJECT_PRICE_SAR, workspacesConfigured } from "./feature";

export type WorkspaceAddon = { enabled: boolean; extraProjects: number; /** Riyals a month for each extra project, before tax. */ unitPrice: number };

const noAddon = async (): Promise<WorkspaceAddon> => ({ enabled: false, extraProjects: 0, unitPrice: (await getExtraPrices()).workspace });

export async function getWorkspaceAddon(billingTenantId: string): Promise<WorkspaceAddon> {
  if (!workspacesConfigured()) return noAddon();
  await ensureWorkspacesSchema();
  const rows = await prisma.$queryRaw<Array<{ enabled: number | bigint; extra_projects: number | bigint; unit_price: number | bigint | null }>>`SELECT enabled, extra_projects, unit_price FROM workspace_addons WHERE billing_tenant_id = ${billingTenantId}`;
  const row = rows[0];
  if (!row) return noAddon();
  const extraProjects = Number(row.extra_projects);
  // A client who bought projects before prices were set per client keeps paying what they agreed to.
  const unitPrice = row.unit_price === null ? (extraProjects > 0 ? FIRST_PROJECT_PRICE_SAR : (await getExtraPrices()).workspace) : Number(row.unit_price);
  return { enabled: Number(row.enabled) === 1, extraProjects, unitPrice };
}

/** Written by the platform team only (admin panel). Without a price, the one already set for the account stays. */
export async function setWorkspaceAddon(billingTenantId: string, value: { enabled: boolean; extraProjects: number; unitPrice?: number }, updatedBy: string): Promise<WorkspaceAddon> {
  await ensureWorkspacesSchema();
  const extra = Math.min(50, Math.max(0, Math.floor(value.extraProjects) || 0));
  const enabled = value.enabled ? 1 : 0;
  const unitPrice = value.unitPrice ?? (await getWorkspaceAddon(billingTenantId)).unitPrice;
  const now = new Date().toISOString();
  const changed = await prisma.$executeRaw`UPDATE workspace_addons SET enabled = ${enabled}, extra_projects = ${extra}, unit_price = ${unitPrice}, updated_by = ${updatedBy}, updated_at = ${now} WHERE billing_tenant_id = ${billingTenantId}`;
  if (!changed) await prisma.$executeRaw`INSERT INTO workspace_addons (billing_tenant_id, enabled, extra_projects, unit_price, updated_by, updated_at) VALUES (${billingTenantId}, ${enabled}, ${extra}, ${unitPrice}, ${updatedBy}, ${now})`;
  return { enabled: enabled === 1, extraProjects: extra, unitPrice };
}
