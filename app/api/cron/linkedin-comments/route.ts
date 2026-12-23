import { linkedinCommentCutoff, purgeExpiredLinkedinComments } from "../../../../lib/linkedin-data";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "../../../../lib/prisma";
import { ensureSchema, getIntegrationSettings } from "../../../../lib/database";
import { listRecentPostUrns, listPostComments } from "../../../../lib/linkedin";
import { storeLinkedinComment } from "../../../../lib/linkedin-inbox";
import { isCronRequestAuthorized } from "../../../../lib/cron-auth";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  if (!isCronRequestAuthorized(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  await ensureSchema();
  const purged = await purgeExpiredLinkedinComments().catch((error) => {
    console.error("Deleting expired LinkedIn comments failed", error);
    return { deleted: 0 };
  });
  const cutoff = linkedinCommentCutoff();

  const integrations = await prisma.integrationSetting.findMany({
    where: { provider: "linkedin", status: "connected" },
    select: { tenantId: true },
    take: 100
  });

  let tenantsProcessed = 0;
  let synced = 0;
  const errors: Array<{ tenantId: string; error: string }> = [];

  for (const { tenantId } of integrations) {
    try {
      const settings = await getIntegrationSettings("linkedin", tenantId);
      if (!settings.accessToken?.trim()) continue;

      // The Page the workspace chose, not whichever LinkedIn lists first.
      const orgId = settings.linkedinOrgId;
      if (!orgId) continue;

      const postUrns = await listRecentPostUrns(settings, `urn:li:organization:${orgId}`, 10);
      const sinceIso = settings.linkedinCommentsSyncedAt;
      let latestSeen = sinceIso;

      for (const postUrn of postUrns) {
        const comments = await listPostComments(settings, postUrn, 20);
        // The Page may have been changed or disconnected meanwhile: its comments must not come back.
        if (!(await prisma.integrationSetting.count({ where: { id: settings.id, tenantId, linkedinOrgId: orgId } }))) break;
        for (const comment of comments) {
          // What the Page itself wrote on LinkedIn is not a customer's comment.
          if (comment.actorUrn === `urn:li:organization:${orgId}`) continue;
          if (sinceIso && comment.createdAt && comment.createdAt <= sinceIso) continue;
          // Already past the time LinkedIn allows it to be stored.
          if (comment.createdAt && comment.createdAt < cutoff) continue;
          await storeLinkedinComment({ tenantId, comment });
          synced += 1;
          if (!latestSeen || comment.createdAt > latestSeen) latestSeen = comment.createdAt;
        }
      }

      if (latestSeen && latestSeen !== sinceIso) {
        await prisma.integrationSetting.updateMany({
          where: { id: settings.id, tenantId, linkedinOrgId: orgId },
          data: { linkedinCommentsSyncedAt: latestSeen }
        });
      }

      tenantsProcessed += 1;
    } catch (error) {
      console.error("LinkedIn comment sync failed", { tenantId, error });
      errors.push({
        tenantId,
        error: error instanceof Error ? error.message : "LinkedIn comment sync failed"
      });
    }
  }

  return NextResponse.json({ ok: errors.length === 0, tenantsProcessed, synced, deleted: purged.deleted, errors });
}
