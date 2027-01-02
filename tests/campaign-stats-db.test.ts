import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-campaign-stats-db.db");
const tenantId = "tenant-campaign-stats";

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-integration-encryption-key");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

describe("campaign numbers come from the recipient rows", () => {
  it("reports failed recipients as failed (not pending), a ledger entry per deduction, and replies", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema, getCampaigns } = await import("../lib/database");
    const { encryptSecret } = await import("../lib/secret-storage");
    const { spawnCampaignOccurrence, processCampaignBatch } = await import("../lib/campaign-engine");
    const { markCampaignReply } = await import("../lib/campaign-reply");
    await ensureSchema();

    await prisma.integrationSetting.create({
      data: {
        id: `wa-${tenantId}`, tenantId, provider: "whatsapp_cloud", status: "connected",
        businessName: "", wabaName: "", phoneNumber: "", phoneNumberId: "test-phone-number-id", wabaId: "",
        appId: "", configId: "", verifyToken: "", accessToken: encryptSecret("test-access-token"),
        webhookUrl: "/api/meta/webhook", updatedAt: new Date().toISOString()
      }
    });
    await prisma.campaignBalance.create({ data: { tenantId, balance: 100, updatedAt: new Date().toISOString() } });
    await prisma.template.create({
      data: {
        id: `tmpl-${tenantId}`, tenantId, name: "promo", message: "عرض خاص!",
        type: "تسويق", category: "MARKETING", language: "ar", status: "معتمد", headerType: "NONE",
        headerText: "", headerMedia: "", footer: "", buttonType: "NONE", buttonText: "", buttonPhone: "", buttonUrl: "",
        syncedAt: "-", lastUsed: "-"
      }
    });
    await prisma.customer.create({
      data: { id: `cust-${tenantId}`, name: "Opted out", phone: "966500000009", initial: "O", tenantId, marketingOptOut: 1, marketingOptOutAt: new Date().toISOString() }
    });

    const phones = ["966500000001", "966500000002", "966500000003", "966500000004", "966500000009"];
    const campaignId = await prisma.$transaction((tx) => spawnCampaignOccurrence(tx, {
      tenantId, name: "حملة الأرقام", templateName: "promo", language: "ar", headerMediaDataUrl: "",
      recipients: phones.map((phone, index) => ({ phone, name: `عميل ${index}` })),
      status: "قيد الإرسال", linkTrackingEnabled: false, destinationUrl: ""
    }));

    // Two numbers are not on WhatsApp; the rest are accepted.
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: { body?: string }) => {
      const to = JSON.parse(String(init?.body ?? "{}")).to as string;
      if (to === "966500000003" || to === "966500000004") {
        return new Response(JSON.stringify({ error: { message: "(#131026) Message undeliverable", code: 131026 } }), { status: 400 });
      }
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${to}` }] }), { status: 200 });
    }));
    await processCampaignBatch(tenantId, 50);
    vi.unstubAllGlobals();

    // One accepted message is later delivered, read, and answered.
    const accepted = await prisma.campaignRecipient.findFirstOrThrow({ where: { campaignId, phone: "966500000001" } });
    await prisma.campaignRecipient.update({ where: { id: accepted.id }, data: { deliveredAt: new Date().toISOString(), readAt: new Date().toISOString() } });
    await markCampaignReply(tenantId, "966500000001");

    const [campaign] = await getCampaigns(tenantId);
    expect(campaign.status).toBe("الحملة أنجزت");
    // The five states are the ones the campaign's report window counts, recipient by recipient.
    const { engagementBucketFor } = await import("../lib/campaign-engagement");
    const { loadOptOutMap, recipientUnsubscribed } = await import("../lib/segments");
    const optOuts = await loadOptOutMap(tenantId);
    const expected = { notReceived: 0, notOpened: 0, opened: 0, clicked: 0, unsubscribed: 0 };
    for (const row of await prisma.campaignRecipient.findMany({ where: { campaignId } })) {
      const bucket = engagementBucketFor({ ...row, unsubscribed: Boolean(row.sentAt) && recipientUnsubscribed(optOuts, row.phone, row.sentAt) });
      if (bucket) expected[bucket] += 1;
    }
    expect(campaign.stats?.buckets).toEqual(expected);
    expect(campaign.stats).toMatchObject({ total: 5, sent: 2, failed: 2, optedOut: 1, pending: 0, complete: true, delivered: 1, read: 1, replied: 1 });
    expect(campaign.stats?.failureReasons).toEqual([{ key: "unregistered", count: 2 }]);
    expect(campaign.sent).toBe(2);
    expect(campaign.progress).toBe("40%");
    expect(campaign.cost).toBeGreaterThan(0);

    // Two credits were spent (the failed sends were refunded) and the ledger has the matching entry.
    expect((await prisma.campaignBalance.findUnique({ where: { tenantId } }))?.balance).toBe(98);
    expect(await prisma.campaignBalanceEntry.findUnique({ where: { id: `usage-${campaignId}` } })).toMatchObject({ messages: -2, kind: "usage", campaignId });
  });

  it("finds the customers who left whatever format their number is stored in", async () => {
    const { prisma } = await import("../lib/prisma");
    const { getCampaigns } = await import("../lib/database");
    const left = "tenant-campaign-left";
    const at = "2026-10-01T00:00:00.000Z";
    await prisma.campaign.create({ data: { id: "left-campaign", tenantId: left, name: "x", headerMediaDataUrl: "data:image/png;base64,AA", total: 5, progress: "100%", status: "الحملة أنجزت", updatedAt: at } });
    await prisma.customer.createMany({ data: ["0500000041", "+966 50 000 0042", "966500000043"].map((phone, index) => ({ id: `left-${index}`, name: "x", phone, initial: "x", tenantId: left, marketingOptOut: 1, marketingOptOutAt: "2026-10-02T00:00:00.000Z" })) });
    await prisma.campaignRecipient.createMany({ data: ["+966500000041", "966500000042", "050-000-0043", "966500000044"].map((phone) => ({ id: `left-${phone}`, campaignId: "left-campaign", tenantId: left, phone, status: "تم الإرسال", sentAt: at, createdAt: at })) });
    const [campaign] = await getCampaigns(left);
    expect(campaign.stats?.buckets).toEqual({ notReceived: 0, notOpened: 1, opened: 0, clicked: 0, unsubscribed: 3 });
    expect(campaign.stats?.unsubscribed).toBe(3);
    expect(campaign.hasHeaderMedia).toBe(true);
  });

  it("counts more customers who left than one query can name", async () => {
    const { prisma } = await import("../lib/prisma");
    const { getCampaigns } = await import("../lib/database");
    const many = "tenant-campaign-many-left";
    const at = "2026-10-01T00:00:00.000Z";
    const phones = Array.from({ length: 1100 }, (_, index) => String(966510000000 + index));
    await prisma.campaign.create({ data: { id: "many-left", tenantId: many, name: "x", total: 1101, progress: "100%", status: "الحملة أنجزت", updatedAt: at } });
    await prisma.customer.createMany({ data: phones.map((phone) => ({ id: `many-${phone}`, name: "x", phone, initial: "x", tenantId: many, marketingOptOut: 1, marketingOptOutAt: "2026-10-02T00:00:00.000Z" })) });
    await prisma.campaignRecipient.createMany({ data: phones.map((phone) => ({ id: `many-${phone}`, campaignId: "many-left", tenantId: many, phone, status: "تم الإرسال", sentAt: at, createdAt: at })) });
    // Never sent to: leaving is not this row's doing.
    await prisma.campaignRecipient.create({ data: { id: "many-unsent", campaignId: "many-left", tenantId: many, phone: phones[0], status: "بانتظار الإرسال", sentAt: "", createdAt: at } });
    const [campaign] = await getCampaigns(many);
    expect(campaign.stats?.unsubscribed).toBe(1100);
  });

  it("backfills a ledger entry for campaigns that sent before the ledger existed", async () => {
    const { prisma } = await import("../lib/prisma");
    const { backfillCampaignBalanceEntries } = await import("../lib/database");
    const now = new Date().toISOString();
    await prisma.campaign.create({
      data: { id: "old-campaign", tenantId, name: "حملة قديمة", templateName: "promo", sent: 7, total: 7, progress: "100%", status: "الحملة أنجزت", updatedAt: now }
    });
    expect(await prisma.campaignBalanceEntry.findUnique({ where: { id: "usage-old-campaign" } })).toBeNull();

    await backfillCampaignBalanceEntries();
    await backfillCampaignBalanceEntries();

    const entries = await prisma.campaignBalanceEntry.findMany({ where: { campaignId: "old-campaign" } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ messages: -7, note: "حملة قديمة" });
  });
});
