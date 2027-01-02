import { purgeExpiredLinkedinComments } from "../../../../lib/linkedin-data";
import { NextRequest, NextResponse } from "next/server";
import { activateDueScheduledCampaigns, activateDueRecurringCampaigns, processCampaignBatch, releaseStuckCampaignRecipients } from "../../../../lib/campaign-engine";
import { prisma } from "../../../../lib/prisma";
import { processDueAutomations } from "../../../../lib/automation-engine";
import { ensureSchema, getIntegrationSettings } from "../../../../lib/database";
import { syncXTenant } from "../../../../lib/x-sync";
import { confirmPaidPendingPayments, reconcileStalePendingPayments, sendTrialEndingReminders, sendTrialEndedFollowUps, sendSubscriptionRenewalReminders, attemptAutoRenewals, syncAllSubscriptionOwners } from "../../../../lib/subscriptions";
import { sendLowBalanceAlerts } from "../../../../lib/campaign-balance-alerts";
import { processDueConversationSummaries } from "../../../../lib/conversation-insights";
import { sendReengagementReminders } from "../../../../lib/reengagement";
import { sendVisitReminders } from "../../../../lib/crm-visit-reminders";
import { escalateUnansweredConversations } from "../../../../lib/response-sla";
import { syncDueProductFeeds } from "../../../../lib/product-feed";
import { reconcileAwaitingOrders } from "../../../../lib/catalog-payments";
import { syncDueZidProducts } from "../../../../lib/zid-products";
import { provisionOpenerTemplates } from "../../../../lib/opener-template";
import { isCronRequestAuthorized } from "../../../../lib/cron-auth";
import { processWebhookRetries } from "../../../../lib/webhooks";
import { ensureEmailPromotionsSchema } from "../../../../lib/email-promotions-schema";
import { activateDueEmailCampaigns, processEmailCampaignBatch } from "../../../../lib/email-promotions";
import { runCustomerCare } from "../../../../lib/customer-care";
import { processStoreCartReminders, syncAllSallaOrderStatuses, tenantsWithDueCartReminders } from "../../../../lib/store-engine";

export const runtime = "nodejs";
export const maxDuration = 60;
/** Each tenant sends 8 messages at a time, about 3 queries each, on the 4 connections this process shares with users' requests (lib/prisma.ts). */
const CAMPAIGN_TENANTS_AT_ONCE = 3;
const baseUrl = () => (process.env.NODE_ENV === "production"
  ? "https://linklysa.io"
  : process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

export async function GET(request: NextRequest) {
  if (!isCronRequestAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureSchema();
  await ensureEmailPromotionsSchema();

  // First, so nothing later in the run can use up its time.
  await purgeExpiredLinkedinComments().catch((error) => {
    console.error("Deleting expired LinkedIn comments failed", error);
  });

  // Early in the run too: a customer who has paid is waiting for this.
  const paymentsConfirmed = await confirmPaidPendingPayments().catch((error) => {
    console.error("Confirming paid pending payments failed", error);
    return null;
  });

  // Only tenants with work due now: a campaign scheduled for later must not take one of the 50 places.
  const now = new Date().toISOString();
  const [campaignTenants, emailCampaignTenants, recurringCampaignTenants, automationTenants, conversationSummaryTenants, xTenants] = await Promise.all([
    prisma.campaign.findMany({
      distinct: ["tenantId"],
      where: { OR: [{ status: "قيد الإرسال" }, { status: "مجدولة", scheduledAt: { not: "", lte: now } }] },
      select: { tenantId: true },
      orderBy: { tenantId: "asc" },
      take: 50
    }),
    prisma.emailCampaign.findMany({
      distinct: ["tenantId"],
      where: { OR: [{ status: "sending" }, { status: "scheduled", scheduledAt: { lte: now } }] },
      select: { tenantId: true },
      orderBy: { tenantId: "asc" },
      take: 50
    }),
    prisma.campaignRecurrence.findMany({
      distinct: ["tenantId"],
      where: { status: "نشطة", nextRunAt: { lte: new Date().toISOString() } },
      select: { tenantId: true },
      orderBy: { tenantId: "asc" },
      take: 50
    }),
    prisma.automationQueueItem.findMany({
      distinct: ["tenantId"],
      where: { runAt: { lte: new Date().toISOString() } },
      select: { tenantId: true },
      orderBy: { tenantId: "asc" },
      take: 50
    }),
    prisma.conversationSummaryQueueItem.findMany({
      distinct: ["tenantId"],
      select: { tenantId: true },
      orderBy: { tenantId: "asc" },
      take: 50
    }),
    prisma.integrationSetting.findMany({
      distinct: ["tenantId"],
      where: { provider: "x", status: "connected" },
      select: { tenantId: true },
      orderBy: { tenantId: "asc" },
      take: 50
    })
  ]);

  const tenantIds = [...new Set([...campaignTenants, ...emailCampaignTenants, ...recurringCampaignTenants, ...automationTenants, ...conversationSummaryTenants].map(({ tenantId }) => tenantId))];
  const xTenantIds = xTenants.map(({ tenantId }) => tenantId);

  // One shared time budget for WhatsApp campaign sending, so the rest of the run still fits in maxDuration.
  const campaignDeadline = Date.now() + 35_000;
  // One tenant's failure is logged and skipped, so it never stops the other tenants or the billing steps below.
  const logFailure = (tenantId: string, error: unknown) => console.error(`Cron tenant work failed for ${tenantId}`, error);
  // Still one tenant after another: all tenants share one email provider account, and an email it refuses for going too fast is marked failed.
  let otherWork = Promise.resolve();
  const runOtherWork = async (tenantId: string) => {
    try {
      await activateDueEmailCampaigns(tenantId);
      await processEmailCampaignBatch(tenantId, 25);
      await processDueAutomations(tenantId);
      await processDueConversationSummaries(tenantId, 10);
    } catch (error) {
      logFailure(tenantId, error);
    }
  };
  // One at a time too: a recurring campaign is copied with its image/video (up to 16 MB) and recipient list.
  const sendingTenants: string[] = [];
  for (const tenantId of tenantIds) {
    try {
      await activateDueScheduledCampaigns(tenantId);
      await activateDueRecurringCampaigns(tenantId);
      sendingTenants.push(tenantId);
    } catch (error) {
      logFailure(tenantId, error);
    }
  }
  let nextTenant = 0;
  const campaignWorker = async () => {
    while (nextTenant < sendingTenants.length) {
      const tenantId = sendingTenants[nextTenant++];
      try {
        await processCampaignBatch(tenantId, 500, { deadlineAt: campaignDeadline });
        otherWork = otherWork.then(() => runOtherWork(tenantId));
      } catch (error) {
        logFailure(tenantId, error);
      }
    }
  };
  await Promise.all(Array.from({ length: CAMPAIGN_TENANTS_AT_ONCE }, campaignWorker));
  await otherWork;

  const stuckRecipients = await releaseStuckCampaignRecipients().catch((error) => {
    console.error("Releasing stuck campaign recipients failed", error);
    return { released: 0 };
  });

  // Abandoned-cart reminders of connected online stores (Salla / Zid); a failure here never stops the rest of the run.
  let storeCartRemindersSent = 0;
  try {
    for (const tenantId of await tenantsWithDueCartReminders()) storeCartRemindersSent += await processStoreCartReminders(tenantId, 25);
  } catch (error) {
    console.error("Store cart reminders failed", error);
  }

  // Salla statuses changed in Salla's own dashboard: Salla tells Linkly nothing, so read them and message the customer.
  const sallaStatusMessages = await syncAllSallaOrderStatuses(Date.now() + 10_000);

  const xResults = await Promise.allSettled(xTenantIds.map(async (tenantId) => {
    const settings = await getIntegrationSettings("x", tenantId);
    return syncXTenant(settings);
  }));
  const xSynced = xResults.reduce((total, result) => (
    result.status === "fulfilled" && result.value.ok ? total + result.value.synced : total
  ), 0);

  const paymentsReconciled = await reconcileStalePendingPayments().catch((error) => {
    console.error("Stale payment reconcile failed", error);
    return null;
  });
  // Owner details edited before the employee edit kept them in sync (once per server process).
  const ownersSynced = await syncAllSubscriptionOwners().catch((error) => {
    console.error("Owner details sync failed", error);
    return 0;
  });
  const shopifyBilling = await (async () => {
    const { settleStaleShopifyCheckouts, syncShopifyRenewals } = await import("../../../../lib/shopify-billing");
    return { checkouts: await settleStaleShopifyCheckouts(), renewals: await syncShopifyRenewals() };
  })().catch((error) => {
    console.error("Shopify billing sync failed", error);
    return null;
  });
  const autoRenewals = await attemptAutoRenewals(baseUrl()).catch((error) => {
    console.error("Subscription auto-renewals failed", error);
    return { charged: 0, failed: 0 };
  });
  const trialReminders = await sendTrialEndingReminders(baseUrl()).catch((error) => {
    console.error("Trial reminders failed", error);
    return { sent: 0 };
  });
  const trialFollowUps = await sendTrialEndedFollowUps(baseUrl()).catch((error) => {
    console.error("Trial follow-ups failed", error);
    return { sent: 0 };
  });
  const renewalReminders = await sendSubscriptionRenewalReminders(baseUrl()).catch((error) => {
    console.error("Subscription renewal reminders failed", error);
    return { sent: 0 };
  });
  const lowBalanceAlerts = await sendLowBalanceAlerts(baseUrl()).catch((error) => {
    console.error("Low balance alerts failed", error);
    return { sent: 0 };
  });
  const reengagementReminders = await sendReengagementReminders().catch((error) => {
    console.error("Reengagement reminders failed", error);
    return { sent: 0 };
  });
  const visitReminders = await sendVisitReminders().catch((error) => {
    console.error("Visit reminders failed", error);
    return { sent: 0, failed: 0 };
  });
  const escalations = await escalateUnansweredConversations().catch((error) => {
    console.error("Unanswered-conversation escalation failed", error);
    return { escalated: 0 };
  });

  const productFeeds = await syncDueProductFeeds().catch((error) => {
    console.error("Product feed sync failed", error);
    return { synced: 0, failed: 0 };
  });

  const zidProducts = await syncDueZidProducts().catch((error) => {
    console.error("Zid product sync failed", error);
    return { synced: 0, failed: 0 };
  });

  const orderPayments = await reconcileAwaitingOrders().catch((error) => {
    console.error("Order payment reconcile failed", error);
    return { checked: 0 };
  });

  const webhookRetries = await processWebhookRetries().catch((error) => {
    console.error("Webhook retries failed", error);
    return { attempted: 0, delivered: 0, dead: 0, cancelled: 0 };
  });

  const customerCare = await runCustomerCare().catch((error) => {
    console.error("Customer care failed", error);
    return { sent: 0 };
  });

  const openerTemplates = await provisionOpenerTemplates().catch((error) => {
    console.error("Opener template provisioning failed", error);
    return null;
  });

  return NextResponse.json({ ok: true, stuckRecipients, storeCartRemindersSent, sallaStatusMessages, zidProducts, orderPayments, tenantsProcessed: tenantIds.length, xTenantsProcessed: xTenantIds.length, xSynced, paymentsConfirmed, paymentsReconciled, ownersSynced, shopifyBilling, autoRenewals, trialReminders, trialFollowUps, renewalReminders, lowBalanceAlerts, reengagementReminders, visitReminders, escalations, productFeeds, webhookRetries, openerTemplates, customerCare });
}
