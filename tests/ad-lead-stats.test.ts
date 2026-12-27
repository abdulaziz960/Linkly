import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-ad-lead-stats.db");
const tenantId = "t-ads";

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

const base = { platform: "tiktok" as const, adId: "", headline: "", adGroupName: "", matchedBy: "lead_form", utmMedium: "", utmCampaign: "", utmContent: "" };

describe("names of an ad lead", () => {
  it("reads each platform's own shape", async () => {
    const { adNames } = await import("../lib/ad-lead-stats");
    expect(adNames({ ...base, headline: "حملة", adGroupName: "الرياض", adId: "فيديو 1" })).toEqual({ campaign: "حملة", group: "الرياض", ad: "فيديو 1", adKey: "فيديو 1" });
    expect(adNames({ ...base, platform: "meta", adId: "120", headline: "أ · ب · إعلان" })).toEqual({ campaign: "أ · ب", group: "", ad: "إعلان", adKey: "120" });
    expect(adNames({ ...base, platform: "meta", adId: "120", headline: "حملة · فيديو · 2", utmMedium: "lead_ad", utmCampaign: "حملة", utmContent: "فيديو · 2" })).toMatchObject({ campaign: "حملة", ad: "فيديو · 2" });
    // Snapchat sends the form, whose id is not an ad.
    expect(adNames({ ...base, platform: "snapchat", adId: "form-9", headline: "نموذج" })).toMatchObject({ campaign: "نموذج", ad: "" });
    expect(adNames({ ...base, platform: "meta", matchedBy: "referral", adId: "55", headline: "احجز الآن" })).toMatchObject({ campaign: "", ad: "احجز الآن", adKey: "55" });
    expect(adNames({ ...base, matchedBy: "tracking_link", headline: "رابط" })).toMatchObject({ campaign: "رابط", ad: "" });
  });
});

describe("ad lead stats", () => {
  it("ranks campaigns, groups and ads and follows the leads to the sale", async () => {
    const { prisma } = await import("../lib/prisma");
    const { recordFormAdSource } = await import("../lib/ad-source");
    const { recordLeadEvent } = await import("../lib/lead-timeline");
    const { getAdLeadStats } = await import("../lib/ad-lead-stats");
    expect(await getAdLeadStats(tenantId, {})).toMatchObject({ total: 0, platforms: [] });

    const add = async (id: string, stage: string, at: string, source: { platform?: "tiktok" | "snapchat"; campaign: string; group?: string; ad?: string }, tenant = tenantId, history: string[] = []) => {
      await prisma.customer.create({ data: { id, tenantId: tenant, name: id, phone: id, initial: "ع" } });
      await prisma.conversation.create({ data: { id, tenantId: tenant, customerId: id, channel: "whatsapp", status: "assigned", assignee: "", lastMessage: "x", pipelineStage: stage } });
      await recordFormAdSource({ tenantId: tenant, conversationId: id, platform: source.platform ?? "tiktok", adId: source.ad, headline: source.campaign, adGroupName: source.group });
      await prisma.$executeRaw`UPDATE conversation_ad_source SET created_at = ${at} WHERE conversation_id = ${id}`;
      for (const to of history) await recordLeadEvent({ tenantId: tenant, conversationId: id, kind: "stage", to });
    };
    const a = { campaign: "حملة أ", group: "الرياض", ad: "فيديو" };
    await add("l1", "فاز", "2026-11-05T09:00:00.000Z", a); // straight to a sale
    await add("l2", "خسر", "2026-11-05T09:00:00.000Z", a, tenantId, ["مؤهل", "تم الحجز", "خسر"]); // booked, then lost
    await add("l3", "مؤهل", "2026-11-05T09:00:00.000Z", { ...a, group: "جدة" }, tenantId, ["فاز", "مؤهل"]); // sale undone
    await add("l4", "جديد", "2026-11-04T21:00:00.000Z", { campaign: "حملة ب" }); // Riyadh midnight of the 5th; no group or ad
    await add("l5", "جديد", "2026-11-04T20:59:59.000Z", { platform: "snapchat", campaign: "نموذج سناب", ad: "form-1" }); // still the 4th
    await add("x1", "فاز", "2026-11-05T09:00:00.000Z", a, "t-other");

    const day = await getAdLeadStats(tenantId, { from: "2026-11-05", to: "2026-11-05" });
    expect(day.total).toBe(4);
    expect(day.levels.campaign.rows.map((row) => [row.name, row.leads, row.qualified, row.booked, row.sold])).toEqual([["حملة أ", 3, 3, 2, 1], ["حملة ب", 1, 0, 0, 0]]);
    expect(day.levels.group.rows.map((row) => [row.name, row.parent, row.leads])).toEqual([["الرياض", "حملة أ", 2], ["جدة", "حملة أ", 1]]);
    expect(day.levels.group.unnamed).toBe(1);
    // The same ad name in two ad groups stays two ads.
    expect(day.levels.ad.rows.map((row) => [row.name, row.parent, row.leads])).toEqual([["فيديو", "حملة أ · الرياض", 2], ["فيديو", "حملة أ · جدة", 1]]);

    const all = await getAdLeadStats(tenantId, { platform: "snapchat" });
    expect(all).toMatchObject({ total: 1, platforms: ["snapchat", "tiktok"] });
    expect(all.levels.campaign.rows[0]).toMatchObject({ name: "نموذج سناب", platform: "snapchat" });
    expect(all.levels.ad).toEqual({ rows: [], unnamed: 1 });
  });
});
