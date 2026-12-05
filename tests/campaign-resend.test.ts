import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-campaign-resend.db");
const tenantId = "tenant-resend";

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

describe("resending a campaign by reason", () => {
  it("queues only the chosen reasons, from both kinds of failure, in batches", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { OPT_OUT_ERROR } = await import("../lib/campaign-metrics");
    const { countByReason, missedRecipients, requeueByReason } = await import("../lib/campaign-resend");
    await ensureSchema();
    const now = new Date().toISOString();
    await prisma.campaign.create({ data: { id: "camp-resend", tenantId, name: "حملة", templateName: "promo", sent: 5, total: 8, progress: "62.5%", status: "الحملة أنجزت", updatedAt: now } });
    await prisma.customer.create({ data: { id: "resend-out", name: "Left", phone: "966500000106", initial: "L", tenantId, marketingOptOut: 1, marketingOptOutAt: now } });
    const sent = { status: "تم الإرسال", sentAt: now, messageId: "wamid" };
    const rows: Array<Record<string, unknown>> = [
      { ...sent, deliveryFailed: 1, deliveryError: "Business eligibility payment issue (Meta #131042)" },
      { status: "فشل الإرسال", error: "(#131056) pair rate limit hit" },
      { ...sent, deliveryFailed: 1, deliveryError: "(#130429) Rate limit hit" },
      { status: "فشل الإرسال", error: "(#131026) Message undeliverable" },
      { ...sent, deliveryFailed: 1, deliveryError: "payment issue 131042", readAt: now },
      { status: "فشل الإرسال", error: "payment issue 131042" },
      { status: "فشل الإرسال", error: OPT_OUT_ERROR },
      { ...sent }
    ];
    for (const [index, row] of rows.entries()) {
      await prisma.campaignRecipient.create({ data: { id: `r${index}`, campaignId: "camp-resend", tenantId, phone: `9665000001${String(index + 1).padStart(2, "0")}`, createdAt: `2026-01-01T00:00:0${index}Z`, ...row } });
    }
    // r5 belongs to the customer who left; r4 was read after all; r6 opted out; r7 arrived.
    expect(countByReason(await missedRecipients(tenantId, "camp-resend"))).toEqual([{ key: "rate_limit", count: 2 }, { key: "payment_issue", count: 1 }, { key: "unregistered", count: 1 }]);

    expect(await requeueByReason(tenantId, "camp-resend", ["rate_limit", "payment_issue", "unregistered"], 2)).toBe(2);
    expect(await requeueByReason(tenantId, "camp-resend", ["rate_limit", "payment_issue", "unregistered"])).toBe(1);
    const after = await prisma.campaignRecipient.findMany({ where: { campaignId: "camp-resend", status: "قيد الإرسال" }, orderBy: { id: "asc" } });
    expect(after.map((row) => row.id)).toEqual(["r0", "r1", "r2"]);
    expect(after.every((row) => !row.deliveryFailed && !row.error && !row.messageId)).toBe(true);
    // Two of the three had been counted as sent.
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: "camp-resend" } })).sent).toBe(3);
  });
});
