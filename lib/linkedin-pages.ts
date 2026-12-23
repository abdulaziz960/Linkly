import type { IntegrationSettings } from "../app/dashboard/types";
import type { LinkedinPage } from "./linkedin";
import { deleteLinkedinData } from "./linkedin-data";
import { prisma } from "./prisma";
import { channelUsedByOtherProject } from "./workspaces/channels";

/**
 * Connects one of the member's Company Pages to the workspace. Moving to another Page deletes what was read from the
 * previous one: its comments must not stay (lib/linkedin-data.ts), and a reply to one would be sent as the new Page.
 */
export async function selectLinkedinPage(settings: IntegrationSettings, page: LinkedinPage): Promise<{ ok: true } | { ok: false; usedBy: string }> {
  const usedBy = await channelUsedByOtherProject(settings.tenantId, { linkedinOrgId: page.id });
  if (usedBy) return { ok: false, usedBy };
  const changed = settings.linkedinOrgId !== page.id;
  await prisma.integrationSetting.updateMany({
    where: { id: settings.id, tenantId: settings.tenantId },
    data: { status: "connected", linkedinOrgId: page.id, linkedinOrgName: page.name, businessName: page.name, ...(changed ? { linkedinCommentsSyncedAt: "" } : {}) }
  });
  if (changed) await deleteLinkedinData(settings.tenantId);
  return { ok: true };
}

/** Signed in, but the Page is still to be chosen (several, and none of them is the connected one). */
export async function waitForLinkedinPage(settings: IntegrationSettings) {
  await prisma.integrationSetting.updateMany({
    where: { id: settings.id, tenantId: settings.tenantId },
    data: { status: "pending", linkedinOrgId: "", linkedinOrgName: "", businessName: "", linkedinCommentsSyncedAt: "" }
  });
  if (settings.linkedinOrgId) await deleteLinkedinData(settings.tenantId);
}
