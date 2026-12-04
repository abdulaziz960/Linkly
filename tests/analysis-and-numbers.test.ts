import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { topicHealth } from "../lib/analysis-types";
import { computeAllowedViews } from "../lib/permissions";

const testDbPath = join(process.cwd(), "tests", ".tmp-analysis-numbers.db");
const tenantId = "tenant-analysis";

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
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

async function seedChat(id: string, phone: string, name: string, assignee: string, at: string) {
  const { prisma } = await import("../lib/prisma");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
  await prisma.customer.create({ data: { id: `cust-${id}`, name, phone, initial: "ع", tenantId } });
  await prisma.conversation.create({ data: { id, customerId: `cust-${id}`, channel: "whatsapp", lastMessage: "x", status: "assigned", assignee, lastActivityAt: at, tenantId } });
  await prisma.message.create({ data: { id: `msg-${id}`, conversationId: id, direction: "in", text: "ابي الغي الطلب", time: "00:00", createdAt: at } });
}

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

describe("conversation analytics", () => {
  it("belongs to the owner and supervisors only", () => {
    expect(computeAllowedViews("مالك الحساب", "")).toContain("analytics");
    expect(computeAllowedViews("مشرف", "محادثات")).toContain("analytics");
    expect(computeAllowedViews("مشرف", "الكل")).toContain("analytics");
    expect(computeAllowedViews("موظف", "الكل")).not.toContain("analytics");
    expect(computeAllowedViews("موظف", "تقارير")).not.toContain("analytics");
  });

  it("reads only a well-formed answer from the model", async () => {
    const { parseAnalysis } = await import("../lib/conversation-analysis");
    expect(parseAnalysis('```json\n{"summary":"العميل ألغى الطلب.","topic":"إلغاء الطلب","sentiment":"negative"}\n```')).toEqual({ summary: "العميل ألغى الطلب.", topic: "إلغاء الطلب", sentiment: "negative" });
    expect(parseAnalysis('{"summary":"x","topic":"y","sentiment":"furious"}')?.sentiment).toBe("neutral");
    for (const bad of ["", "العميل ألغى الطلب", "{}", '{"summary":"x"}', "{broken"]) expect(parseAnalysis(bad)).toBeNull();
  });

  it("judges a topic by how its customers feel", () => {
    expect(topicHealth(["negative", "neutral"])).toBe("attention");
    expect(topicHealth(["neutral", "neutral"])).toBe("watch");
    expect(topicHealth(["positive", "negative"])).toBe("watch");
    expect(topicHealth(["positive", "positive", "neutral"])).toBe("good");
  });

  it("groups the analyzed conversations by topic within what the viewer may see, and lists what still waits", async () => {
    const { prisma } = await import("../lib/prisma");
    const { getTopicAnalytics, conversationsAwaitingAnalysis } = await import("../lib/conversation-analysis");
    await seedChat("conv-a1", "966500000001", "أحمد", "سارة", ago(5));
    await seedChat("conv-a2", "966500000002", "منى", "خالد", ago(4));
    await seedChat("conv-a3", "966500000003", "ريم", "سارة", ago(3));
    for (const [conversationId, mood] of [["conv-a1", "منزعج"], ["conv-a2", "منزعج"]]) {
      await prisma.conversationInsight.create({ data: { id: `cin-${conversationId}`, conversationId, tenantId, intent: "إلغاء الطلب", satisfactionLevel: mood, summary: "ملخص", createdAt: ago(1) } });
    }
    const all = await getTopicAnalytics(tenantId, 30);
    expect(all).toMatchObject({ total: 3, analyzed: 2, pending: 1, sentiments: { negative: 2, neutral: 0, positive: 0 } });
    expect(all.topics).toHaveLength(1);
    expect(all.topics[0]).toMatchObject({ name: "إلغاء الطلب", health: "attention" });
    expect((await getTopicAnalytics(tenantId, 30, ["سارة"])).topics[0].conversations.map((item) => item.id)).toEqual(["conv-a1"]);

    // A message after the summary makes it wait again.
    await prisma.message.create({ data: { id: "msg-later", conversationId: "conv-a1", direction: "in", text: "وين الرد", time: "00:00", createdAt: new Date().toISOString() } });
    expect((await conversationsAwaitingAnalysis(tenantId, 30)).sort()).toEqual(["conv-a1", "conv-a3"]);
  });

  it("does nothing while the workspace's AI is off", async () => {
    const { analyzeConversation } = await import("../lib/conversation-analysis");
    expect(await analyzeConversation(tenantId, "user", "conv-a3")).toEqual({ ok: false, reason: "disabled" });
  });
});

describe("numbers earlier campaigns found not to be on WhatsApp", () => {
  it("leaves out only numbers whose newest answer says so", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { excludeNumbersNotOnWhatsApp } = await import("../lib/unreachable-numbers");
    await ensureSchema();
    let n = 0;
    const row = (phone: string, hours: number, data: { error?: string; deliveryError?: string; deliveredAt?: string }, tenant = tenantId) =>
      prisma.campaignRecipient.create({ data: { id: `rcp-${++n}`, campaignId: "cmp", tenantId: tenant, phone, createdAt: ago(hours), ...data } });

    await row("966511111111", 48, { deliveryError: "Message undeliverable" });
    await row("966522222222", 72, { error: "(#131026) Message undeliverable" });
    await row("966522222222", 24, { deliveredAt: ago(23) });
    await row("966533333333", 48, { error: "الرصيد غير كافٍ" });
    await row("966544444444", 48, { deliveryError: "131026" }, "tenant-other");
    await row("966500000001", 48, { deliveryError: "131026" });
    await row("966555555555", 90, { error: "131026" });
    await row("966555555555", 20, { error: "rate limit" });

    const audience = ["966511111111", "966522222222", "966533333333", "966544444444", "966500000001", "966555555555", "966566666666"].map((phone) => ({ phone, name: "" }));
    const result = await excludeNumbersNotOnWhatsApp(tenantId, audience);
    // 966500000001 wrote to the workspace after its failure (seeded above), so it is plainly on WhatsApp.
    expect(result.excluded).toBe(2);
    expect(result.recipients.map((item) => item.phone)).toEqual(["966522222222", "966533333333", "966544444444", "966500000001", "966566666666"]);
  });
});

describe("analytics by package", () => {
  it("starts at Small Enterprises, where the platform's own assistant is included", async () => {
    const { lockedViewsForPlan, grantableForPlan, INDIVIDUALS_PLAN, REGULAR_PLAN, SMALL_ORG_PLAN, LARGE_ORG_PLAN } = await import("../lib/plan-access");
    for (const plan of [INDIVIDUALS_PLAN, REGULAR_PLAN]) {
      expect(lockedViewsForPlan(plan)).toContain("analytics");
      // The admin can still open either one for a single client.
      expect(grantableForPlan(plan, "").features).toContain("advancedSegments");
      expect(grantableForPlan(plan, "").views).toContain("analytics");
    }
    for (const plan of [SMALL_ORG_PLAN, LARGE_ORG_PLAN]) expect(lockedViewsForPlan(plan)).not.toContain("analytics");
  });
});
