import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-campaign-refunds.db");
const tenantId = "tenant-refunds";

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-integration-encryption-key");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

describe("a message that never arrived gives its credit back", () => {
  it("refunds once, takes it again if it arrives after all, and leaves received messages alone", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { markCampaignDeliveryFailed, reverseCampaignRefund, refundedMessagesByCampaign } = await import("../lib/campaign-refunds");
    await ensureSchema();
    const now = new Date().toISOString();
    await prisma.campaignBalance.create({ data: { tenantId, balance: 10, updatedAt: now } });
    await prisma.campaign.create({ data: { id: "camp-refund", tenantId, name: "عرض", sent: 3, total: 3, progress: "100%", status: "الحملة أنجزت", updatedAt: now } });
    for (const [id, extra] of [["a", {}], ["b", { deliveredAt: now }], ["c", {}]] as const) {
      await prisma.campaignRecipient.create({ data: { id: `r-${id}`, campaignId: "camp-refund", tenantId, phone: `9665000002${id}`, status: "تم الإرسال", sentAt: now, messageId: `wamid.${id}`, createdAt: now, ...extra } });
    }
    const balance = async () => (await prisma.campaignBalance.findUniqueOrThrow({ where: { tenantId } })).balance;

    await markCampaignDeliveryFailed(tenantId, "wamid.a", "(#131049)");
    await markCampaignDeliveryFailed(tenantId, "wamid.a", "(#131049)");
    expect(await balance()).toBe(11);
    // Already delivered, billable according to Meta, or not a campaign message: nothing comes back.
    await markCampaignDeliveryFailed(tenantId, "wamid.b", "late");
    await markCampaignDeliveryFailed(tenantId, "wamid.c", "late", true);
    await markCampaignDeliveryFailed(tenantId, "wamid.unknown", "late");
    expect(await balance()).toBe(11);
    expect((await refundedMessagesByCampaign(tenantId)).get("camp-refund")).toBe(1);
    expect((await prisma.campaignBalanceEntry.findUniqueOrThrow({ where: { id: "refund-camp-refund" } })).messages).toBe(1);

    await reverseCampaignRefund(tenantId, "wamid.a");
    await reverseCampaignRefund(tenantId, "wamid.a");
    expect(await balance()).toBe(10);
    expect((await prisma.campaignBalanceEntry.findUniqueOrThrow({ where: { id: "refund-camp-refund" } })).messages).toBe(0);
    expect((await refundedMessagesByCampaign(tenantId)).get("camp-refund")).toBeUndefined();
  });
});
