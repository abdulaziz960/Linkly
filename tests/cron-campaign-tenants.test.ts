import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const tenants = Array.from({ length: 12 }, (_, index) => `tenant-${String(index).padStart(2, "0")}`);
const work = vi.hoisted(() => ({ campaign: vi.fn(), email: vi.fn(), automations: vi.fn() }));

vi.mock("../lib/prisma", () => {
  const none = { findMany: async () => [] };
  return {
    prisma: {
      campaign: { findMany: async () => tenants.map((tenantId) => ({ tenantId })) },
      emailCampaign: none, campaignRecurrence: none, automationQueueItem: none, conversationSummaryQueueItem: none, integrationSetting: none
    }
  };
});
vi.mock("../lib/campaign-engine", () => ({
  activateDueScheduledCampaigns: async () => {}, activateDueRecurringCampaigns: async () => {},
  processCampaignBatch: work.campaign, releaseStuckCampaignRecipients: async () => ({ released: 0 })
}));
vi.mock("../lib/email-promotions", () => ({ activateDueEmailCampaigns: async () => {}, processEmailCampaignBatch: work.email }));
vi.mock("../lib/automation-engine", () => ({ processDueAutomations: work.automations }));
vi.mock("../lib/conversation-insights", () => ({ processDueConversationSummaries: async () => {} }));
vi.mock("../lib/database", () => ({ ensureSchema: async () => {}, getIntegrationSettings: async () => ({}) }));
vi.mock("../lib/email-promotions-schema", () => ({ ensureEmailPromotionsSchema: async () => {} }));
vi.mock("../lib/linkedin-data", () => ({ purgeExpiredLinkedinComments: async () => 0 }));
vi.mock("../lib/x-sync", () => ({ syncXTenant: async () => ({ ok: false }) }));
vi.mock("../lib/subscriptions", () => {
  const nothing = async () => null;
  return {
    confirmPaidPendingPayments: nothing, reconcileStalePendingPayments: nothing, sendTrialEndingReminders: nothing, sendTrialEndedFollowUps: nothing,
    sendSubscriptionRenewalReminders: nothing, attemptAutoRenewals: nothing, syncAllSubscriptionOwners: nothing
  };
});
vi.mock("../lib/shopify-billing", () => ({ settleStaleShopifyCheckouts: async () => 0, syncShopifyRenewals: async () => 0 }));
vi.mock("../lib/campaign-balance-alerts", () => ({ sendLowBalanceAlerts: async () => null }));
vi.mock("../lib/reengagement", () => ({ sendReengagementReminders: async () => null }));
vi.mock("../lib/crm-visit-reminders", () => ({ sendVisitReminders: async () => null }));
vi.mock("../lib/response-sla", () => ({ escalateUnansweredConversations: async () => null }));
vi.mock("../lib/product-feed", () => ({ syncDueProductFeeds: async () => null }));
vi.mock("../lib/catalog-payments", () => ({ reconcileAwaitingOrders: async () => null }));
vi.mock("../lib/zid-products", () => ({ syncDueZidProducts: async () => null }));
vi.mock("../lib/opener-template", () => ({ provisionOpenerTemplates: async () => null }));
vi.mock("../lib/webhooks", () => ({ processWebhookRetries: async () => null }));
vi.mock("../lib/customer-care", () => ({ runCustomerCare: async () => null }));
vi.mock("../lib/store-engine", () => ({ processStoreCartReminders: async () => 0, syncAllSallaOrderStatuses: async () => 0, tenantsWithDueCartReminders: async () => [] }));

/** Work that counts how many calls overlap. */
function overlapping() {
  const seen = { now: 0, peak: 0 };
  return { seen, run: async () => {
    seen.peak = Math.max(seen.peak, ++seen.now);
    await new Promise((resolve) => setTimeout(resolve, 10));
    seen.now -= 1;
  } };
}

async function runCron() {
  const { GET } = await import("../app/api/cron/campaigns/route");
  return GET(new NextRequest("http://localhost/api/cron/campaigns", { headers: { authorization: "Bearer cron-test-secret" } }));
}
const calledFor = (mock: typeof work.campaign) => mock.mock.calls.map(([tenantId]) => tenantId).sort();

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "cron-test-secret");
  Object.values(work).forEach((mock) => mock.mockReset());
});
afterAll(() => vi.unstubAllEnvs());

it("sends the campaigns of 5 tenants at a time, and the emails of one tenant at a time", async () => {
  const campaigns = overlapping();
  const emails = overlapping();
  work.campaign.mockImplementation(campaigns.run);
  work.email.mockImplementation(emails.run);
  expect((await runCron()).status).toBe(200);
  expect(campaigns.seen.peak).toBe(5);
  expect(emails.seen).toEqual({ now: 0, peak: 1 });
  expect(calledFor(work.campaign)).toEqual(tenants);
  expect(calledFor(work.email)).toEqual(tenants);
});

it("one tenant's failure never stops the other tenants or the rest of the run", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  work.campaign.mockImplementation(async (tenantId: string) => { if (tenantId === tenants[1]) throw new Error("campaign"); });
  work.email.mockImplementation(async (tenantId: string) => { if (tenantId === tenants[3]) throw new Error("email"); });
  expect((await runCron()).status).toBe(200);
  expect(calledFor(work.campaign)).toEqual(tenants);
  expect(calledFor(work.automations)).toEqual(tenants.filter((tenantId) => tenantId !== tenants[1] && tenantId !== tenants[3]));
  expect(logged.mock.calls.map(([message]) => message).sort()).toEqual([tenants[1], tenants[3]].map((tenantId) => `Cron tenant work failed for ${tenantId}`));
  logged.mockRestore();
});
