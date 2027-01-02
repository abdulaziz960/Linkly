import { activityOfBusinessType } from "./business-activity";
import { chargeHalalas } from "./charge-amount";
import { projectChildTenantIds } from "./workspaces/store";
import { extraProjectsCharge } from "./workspaces/addons";
import { clearScheduledPlanIfPaid, getScheduledPlan } from "./scheduled-plan";
import { isViewLockedForPlan } from "./plan-access";
import { createHash, randomBytes, randomUUID } from "crypto";
import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { sendActivationEmail } from "./email";
import { isValidEmail } from "./validation";
import { PAYMENT_STATUS, isQuotePaymentId, isStoragePaymentId, PAYMENT_GATEWAY, mapMoyasarInvoiceStatus, type PaymentKind } from "./payment-status";
import { chargeSavedCard, buildPaymentMetadata, paymentDescription, summarizeMoyasarPayment, isAutoRenewEnabled, type GatewayPaymentDetails } from "./moyasar";
import { storageOrderOf } from "./storage";
import { activateStorage, ensureStorageAddonTable, extraStorageCharge, refreshOpenCheckouts, removeStorage } from "./storage-addon";
import { confirmPromoCodeUsage, releasePromoCodeUsage } from "./promo-codes";
import { encryptSecret, decryptSecret } from "./secret-storage";
import { CYCLE_MONTHS, cyclePriceFor, isBillingCycle, type BillingCycle } from "./billing-pricing";
import { isUnlimitedMessageQuota, UNLIMITED_MESSAGE_CREDIT } from "./message-quota";
import { emailPromotionCreditsForPlan } from "./plan-email-promotions";
import { addPurchasedCredit, boughtEver, rearmLowBalanceAlerts, renewPlanCredit, updateCredit, type CreditState } from "./message-credit";
import { ensureEmailPromotionsSchema } from "./email-promotions-schema";
import { AWAITING_PAYMENT_STATUS, isValidRenewalAt } from "./subscription-access";
import { invalidateTenantSubscriptionRow, invalidateUserCache } from "./tenant-subscription-row";

/** Length of one paid subscription period, in months, per billing cycle. */
export const SUBSCRIPTION_PERIOD_MONTHS: Record<BillingCycle, number> = CYCLE_MONTHS;

function addMonths(date: Date, months: number) {
  const next = new Date(date.getTime());
  const day = next.getUTCDate();
  next.setUTCMonth(next.getUTCMonth() + months);
  // Clamp "Jan 31 + 1 month" to the last day of February instead of
  // overflowing into March.
  if (next.getUTCDate() !== day) next.setUTCDate(0);
  return next;
}

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Denominator days used for a prorated-upgrade credit - see
 * computeProrationCredit. The current plan's paid amount is spread evenly
 * across its own billing cycle length, not always 30 - crediting a yearly
 * payment's unused ~300 remaining days at a 30-day rate would wildly
 * overcredit it.
 */
const PRORATION_PERIOD_DAYS: Record<BillingCycle, number> = { "شهري": 30, "ربع سنوي": 91, "نصف سنوي": 182, "سنوي": 365 };

/**
 * Credit for the unused days of the CURRENT plan when the owner switches
 * plans (or billing cycle) mid-cycle, subtracted from the new plan's list
 * price:
 *   credit = currentPlanAmount / cycleDays * remainingDays
 *   finalAmount = max(0, newPlanPrice - credit)
 * Only applies to an active ("نشط"), still-paid-up subscription changing to
 * a DIFFERENT plan - a trial converting, a suspended account reactivating,
 * an overdue renewal, or a same-plan renewal all pay the full list price
 * (see computeSubscriptionPeriod, which decides period length separately).
 */
export function computeProrationCredit(input: {
  now: Date;
  currentStatus?: string;
  currentPlan?: string;
  currentAmount?: number;
  currentRenewalAt?: string;
  currentBillingCycle?: BillingCycle;
  newPlanName: string;
  newPlanPrice: number;
}) {
  const currentPaidThrough = input.currentRenewalAt ? new Date(input.currentRenewalAt) : null;
  // Only an upgrade (strictly higher list price) is prorated - a downgrade
  // already takes effect immediately at the lower plan's full price with no
  // credit, matching the pre-existing "plan change takes effect immediately"
  // behavior for that case (see the downgrade employee-limit check in
  // app/api/billing/checkout/route.ts, which runs regardless of proration).
  const isUpgrade = Boolean(input.currentPlan) && input.currentPlan !== input.newPlanName && Boolean(input.currentAmount) && input.newPlanPrice > (input.currentAmount ?? 0);
  const stillPaidUp = input.currentStatus === "نشط" && currentPaidThrough !== null && Number.isFinite(currentPaidThrough.getTime()) && currentPaidThrough.getTime() > input.now.getTime();

  if (!isUpgrade || !stillPaidUp || !currentPaidThrough || !input.currentAmount) {
    return { creditAmount: 0, finalAmount: input.newPlanPrice, remainingDays: 0 };
  }

  const cycleDays = PRORATION_PERIOD_DAYS[input.currentBillingCycle ?? "شهري"];
  const remainingDays = (currentPaidThrough.getTime() - input.now.getTime()) / 86_400_000;
  const rawCredit = (input.currentAmount / cycleDays) * remainingDays;
  const creditAmount = Math.round(Math.min(rawCredit, input.newPlanPrice) * 100) / 100;
  const finalAmount = Math.round((input.newPlanPrice - creditAmount) * 100) / 100;
  return { creditAmount, finalAmount, remainingDays: Math.round(remainingDays * 10) / 10 };
}

/**
 * Decides the period a confirmed subscription payment buys.
 *
 * - Renewal of the SAME plan on an active subscription that is still paid
 *   up: the new period starts where the current one ends, so paying a week
 *   early never costs the customer that week.
 * - Anything else (trial converting, suspended account reactivating, an
 *   overdue renewal, or a plan change): the period starts now. The amount
 *   charged for a plan change is prorated separately (computeProrationCredit)
 *   even though the period itself always starts fresh from today.
 */
export function computeSubscriptionPeriod(input: {
  now: Date;
  currentStatus?: string;
  currentPlan?: string;
  currentRenewalAt?: string;
  stagedPlanName?: string;
  billingCycle?: BillingCycle;
  /** A period agreed as a number of months (a quotation), instead of the cycle's own length. */
  months?: number;
}) {
  const currentPaidThrough = input.currentRenewalAt ? new Date(input.currentRenewalAt) : null;
  const samePlan = !input.stagedPlanName || input.stagedPlanName === input.currentPlan;
  const stillPaidUp = input.currentStatus === "نشط" && currentPaidThrough !== null && Number.isFinite(currentPaidThrough.getTime()) && currentPaidThrough.getTime() > input.now.getTime();
  const periodStart = samePlan && stillPaidUp && currentPaidThrough ? currentPaidThrough : input.now;
  const periodEnd = addMonths(periodStart, input.months || SUBSCRIPTION_PERIOD_MONTHS[input.billingCycle ?? "شهري"]);
  return { periodStart: isoDate(periodStart), periodEnd: isoDate(periodEnd), extendedFromCurrent: periodStart !== input.now };
}

function gatewayColumns(details?: GatewayPaymentDetails) {
  return {
    ...(details?.gateway ? { gateway: details.gateway } : {}),
    ...(details?.gatewayStatus !== undefined ? { gatewayStatus: details.gatewayStatus } : {}),
    ...(details?.gatewayPaymentId !== undefined ? { gatewayPaymentId: details.gatewayPaymentId } : {}),
    ...(details?.paymentMethod !== undefined ? { paymentMethod: details.paymentMethod } : {}),
    ...(details?.failureReason !== undefined ? { failureReason: details.failureReason } : {})
  };
}

export const planEmployeeLimits: Record<string, number> = {
  // Original 3 tiers - kept for any legacy Subscription/SubscriptionPayment
  // row still referencing them by name (see applyPricingTierRestructure()
  // in lib/database.ts, which deactivates these without renaming them).
  "باقة البداية": 1,
  "باقة النمو": 3,
  "باقة الأعمال": 10,
  // Current tiers.
  "باقة الأفراد": 1,
  "الباقة العادية": 3,
  "باقة المؤسسات الصغيرة": 6,
  "باقة المؤسسات الكبيرة": 8,
  "باقة الشركات": 100
};

function nowTimestamp() {
  return new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Riyadh",
    numberingSystem: "latn",
    calendar: "gregory"
  }).format(new Date());
}

/** One row per tenant, no aggregates - cheap enough for the admin panel's polled endpoints. */
export async function getSubscriptionRows() {
  await ensureSchema();
  return prisma.subscription.findMany({ orderBy: { createdAt: "desc" } });
}

type TenantCounts = {
  employees: Map<string, number>;
  conversations: Map<string, number>;
  campaignBalances: Map<string, number>;
};

// The per-tenant totals scan every employee, conversation and balance row. They
// only decorate the admin lists, so a few seconds of staleness is invisible, and
// many admin pages / polls in a row share one scan instead of repeating it.
const TENANT_COUNTS_TTL_MS = 30_000;
let tenantCountsCache: { at: number; value: Promise<TenantCounts> } | null = null;

async function loadTenantCounts(): Promise<TenantCounts> {
  const [employeeCounts, conversationCounts, campaignBalances] = await Promise.all([
    prisma.employee.groupBy({ by: ["tenantId"], _count: { _all: true } }),
    prisma.conversation.groupBy({ by: ["tenantId"], _count: { _all: true } }),
    prisma.campaignBalance.findMany({ select: { tenantId: true, balance: true } })
  ]);
  return {
    employees: new Map(employeeCounts.map((row) => [row.tenantId, row._count._all])),
    conversations: new Map(conversationCounts.map((row) => [row.tenantId, row._count._all])),
    campaignBalances: new Map(campaignBalances.map((row) => [row.tenantId, row.balance]))
  };
}

/** Forget the cached totals so the next read scans again (after a change that must show at once). */
export function clearSubscriptionCountsCache() {
  tenantCountsCache = null;
}

function getTenantCounts(): Promise<TenantCounts> {
  // Tests assert on counts straight after writing, so by default they never see a cached scan
  // (ADMIN_COUNTS_CACHE_MS lets the cache's own test turn it on).
  const ttl = process.env.NODE_ENV === "test" ? Number(process.env.ADMIN_COUNTS_CACHE_MS) || 0 : TENANT_COUNTS_TTL_MS;
  if (tenantCountsCache && Date.now() - tenantCountsCache.at < ttl) return tenantCountsCache.value;
  const value = loadTenantCounts();
  const entry = { at: Date.now(), value };
  tenantCountsCache = entry;
  // A failed scan must not be served for the next 30 seconds.
  value.catch(() => {
    if (tenantCountsCache === entry) tenantCountsCache = null;
  });
  return value;
}

export async function getSubscriptions() {
  const [subscriptions, counts] = await Promise.all([getSubscriptionRows(), getTenantCounts()]);
  return subscriptions.map((subscription) => ({
    ...subscription,
    employeeCount: counts.employees.get(subscription.tenantId) ?? 0,
    conversationCount: counts.conversations.get(subscription.tenantId) ?? 0,
    campaignBalance: counts.campaignBalances.get(subscription.tenantId) ?? 0
  }));
}

/**
 * Every caller of this (app/dashboard/page.tsx, app/billing/page.tsx, ...)
 * ends up handing the result to a Client Component prop, which Next.js
 * serializes into the page's payload - so savedCardToken, a live token
 * capable of charging the card with no cardholder present, must never be
 * part of what this returns. Callers that need the raw token (auto-renew
 * charging, disabling it) read it via a direct prisma.subscription call
 * instead, not this function.
 */
export async function getSubscriptionForTenant(tenantId: string) {
  await ensureSchema();
  const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
  if (!subscription) return null;
  const { savedCardToken: _savedCardToken, ...safeSubscription } = subscription;
  return safeSubscription;
}

import { paymentAmounts } from "./payment-amounts";
import { getTestPaymentIds, TEST_PAYMENT_LABEL } from "./test-payments";

const topUpSource = (id: string) => (isStoragePaymentId(id) ? "مساحة تخزين" as const : "شحن رسائل حملات" as const);

/**
 * Every payment request, newest first. A client still waiting for the first payment is not in the payments until they pay: their
 * unfinished attempts are left out, unless includeUnpaidNewClients asks for them (the client's own admin page).
 */
export async function getSubscriptionPayments({ includeUnpaidNewClients = false }: { includeUnpaidNewClients?: boolean } = {}) {
  await ensureSchema();
  const [payments, campaignPayments, subscriptions] = await Promise.all([
    prisma.subscriptionPayment.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.campaignPayment.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.subscription.findMany({ select: { tenantId: true, companyName: true, status: true } })
  ]);

  const awaiting = new Set(includeUnpaidNewClients ? [] : subscriptions.filter((s) => s.status === AWAITING_PAYMENT_STATUS).map((s) => s.tenantId));
  const companyNameByTenant = new Map(subscriptions.map((s) => [s.tenantId, s.companyName]));

  const subscriptionRows = payments.map((payment) => ({
    ...payment,
    ...paymentAmountFields(payment),
    companyName: companyNameByTenant.get(payment.tenantId) || payment.tenantId,
    source: "اشتراك" as const,
    messages: 0
  }));

  const campaignRows = campaignPayments.map((payment) => ({
    ...payment,
    ...paymentAmountFields(payment),
    companyName: companyNameByTenant.get(payment.tenantId) || payment.tenantId,
    source: topUpSource(payment.id)
  }));

  const testIds = await getTestPaymentIds();
  return [...subscriptionRows, ...campaignRows]
    .filter((row) => !awaiting.has(row.tenantId) || row.status === PAYMENT_STATUS.completed || row.status === PAYMENT_STATUS.refunded)
    .map((row) => (testIds.has(row.id) ? { ...row, status: TEST_PAYMENT_LABEL } : row))
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

function paymentAmountFields(payment: { amount: number; amountHalalas: number; gateway: string; metadataJson?: string | null }) {
  const { total, vat, net } = paymentAmounts(payment);
  return { totalAmount: total, vatAmount: vat, netAmount: net };
}

export async function getInvoicesForTenant(tenantId: string) {
  await ensureSchema();
  const [payments, campaignPayments] = await Promise.all([
    prisma.subscriptionPayment.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } }),
    prisma.campaignPayment.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } })
  ]);

  const subscriptionRows = payments.map((payment) => ({ ...payment, source: "اشتراك" as const, messages: 0, storageGb: 0 }));
  const campaignRows = campaignPayments.map((payment) => ({ ...payment, source: topUpSource(payment.id), storageGb: storageOrderOf(payment.metadataJson).gb }));

  return [...subscriptionRows, ...campaignRows].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

/**
 * Fetches one invoice for the printable receipt page - scoped to the
 * requesting tenant so a customer can never load another tenant's invoice
 * by guessing/incrementing an id.
 */
export async function getInvoiceForTenant(tenantId: string, invoiceId: string) {
  await ensureSchema();
  const [subscription, subscriptionPayment, campaignPayment] = await Promise.all([
    prisma.subscription.findUnique({ where: { tenantId } }),
    prisma.subscriptionPayment.findFirst({ where: { id: invoiceId, tenantId } }),
    prisma.campaignPayment.findFirst({ where: { id: invoiceId, tenantId } })
  ]);

  if (subscriptionPayment) {
    return {
      ...subscriptionPayment,
      source: "اشتراك" as const,
      messages: 0,
      storageGb: 0,
      description: `اشتراك Linkly${subscriptionPayment.planName ? ` - ${subscriptionPayment.planName}` : ""}`,
      companyName: subscription?.companyName || tenantId
    };
  }
  if (campaignPayment) {
    return {
      ...campaignPayment,
      source: topUpSource(campaignPayment.id),
      storageGb: storageOrderOf(campaignPayment.metadataJson).gb,
      planName: "",
      planEmployeeLimit: 0,
      description: isStoragePaymentId(campaignPayment.id) ? `مساحة تخزين إضافية ${storageOrderOf(campaignPayment.metadataJson).gb} جيجا (حصة المدة الباقية)` : `شحن ${campaignPayment.messages.toLocaleString("en-US")} رسالة حملات`,
      companyName: subscription?.companyName || tenantId
    };
  }
  return null;
}

function quotedMonths(metadataJson: string | null | undefined): number {
  try {
    const months = Number((JSON.parse(metadataJson || "{}") as { months?: unknown }).months);
    return Number.isInteger(months) && months > 0 ? months : 0;
  } catch {
    return 0;
  }
}

/**
 * Marks a subscription payment as completed and applies its staged plan to
 * the tenant's live subscription - the ONLY place upgraded benefits
 * (plan name, employee limit) get written. Called from both the real
 * Moyasar webhook and the dev-only test-mode confirm route so they can't
 * drift apart. Idempotent: a second call for an already-completed payment
 * is a no-op (returns activated: false) via a compare-and-swap update, so
 * a redelivered webhook or a double confirm click can't double-renew.
 */
export async function applyConfirmedSubscriptionPayment(paymentId: string, details?: GatewayPaymentDetails, allowAutoRenewEnroll = false): Promise<{ activated: boolean; periodStart?: string; periodEnd?: string; previousPlan?: string; newPlan?: string }> {
  await ensureEmailPromotionsSchema();
  const payment = await prisma.subscriptionPayment.findUnique({ where: { id: paymentId } });
  if (!payment) return { activated: false };

  const billingCycle: BillingCycle = isBillingCycle(payment.billingCycle) ? payment.billingCycle : "شهري";

  // A quotation may agree a period of any number of months; its payment says so.
  const agreedMonths = payment.initiatedBy === "quote" ? quotedMonths(payment.metadataJson) : 0;
  const paidMonths = agreedMonths || CYCLE_MONTHS[billingCycle];

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.subscription.findUnique({ where: { tenantId: payment.tenantId } });
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const period = computeSubscriptionPeriod({
      now: nowDate,
      currentStatus: existing?.status,
      currentPlan: existing?.plan,
      currentRenewalAt: existing?.renewalAt,
      stagedPlanName: payment.planName,
      billingCycle,
      months: agreedMonths
    });

    const claimed = await tx.subscriptionPayment.updateMany({
      where: { id: payment.id, status: { not: PAYMENT_STATUS.completed } },
      data: {
        status: PAYMENT_STATUS.completed,
        completedAt: now,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        failedAt: "",
        ...gatewayColumns({ ...details, gatewayStatus: details?.gatewayStatus ?? "paid", failureReason: "" })
      }
    });
    if (claimed.count !== 1) return null;

    // The price without tax (a payment made before tax was added stores what was paid here, as before).
    const amountSar = Math.round(payment.amount);
    const owner = await tx.userAccount.findFirst({
      where: { tenantId: payment.tenantId, role: "مالك الحساب" },
      orderBy: { createdAt: "asc" }
    }) ?? await tx.userAccount.findFirst({
      where: { tenantId: payment.tenantId },
      orderBy: { createdAt: "asc" }
    });

    await tx.subscription.upsert({
      where: { tenantId: payment.tenantId },
      update: {
        status: "نشط",
        amount: amountSar,
        billingCycle,
        renewalAt: period.periodEnd,
        // Paying again is an unambiguous signal the owner wants to keep
        // going, even if they'd previously marked the subscription
        // cancelled (see app/api/billing/cancel).
        cancelledAt: "",
        updatedAt: nowTimestamp(),
        // Any confirmed payment clears the failed-charge counter (the dashboard's "charge failed" notice reads it).
        autoRenewFailCount: 0,
        // Plan/employeeLimit come from the staged plan whenever the payment
        // carries one (every self-serve checkout; admin invoices carry none
        // and leave the plan as-is). Renewing the SAME plan never lowers a
        // limit the platform team raised by hand; a real plan change applies
        // the new plan's limit exactly.
        ...(payment.planName
          ? {
              plan: payment.planName,
              employeeLimit: existing && existing.plan === payment.planName
                ? Math.max(existing.employeeLimit, payment.planEmployeeLimit)
                : payment.planEmployeeLimit
            }
          : {}),
        // allowAutoRenewEnroll must be true (only confirm-payment, with a
        // real enableAutoRenew from the client, and attemptAutoRenewals,
        // re-affirming an already-opted-in subscription, ever pass it) -
        // details.cardToken alone is NOT consent: Moyasar's account may
        // return a token on every card payment regardless of the "save my
        // card" checkbox, and callers with no consent signal at all (the
        // stale-payment reconciler) must never enroll a card just because
        // one happened to come back on the gateway response.
        ...(allowAutoRenewEnroll && isAutoRenewEnabled() && details?.cardToken
          ? {
              autoRenewEnabled: 1,
              savedCardToken: encryptSecret(details.cardToken),
              // A no-cardholder-present token charge (a renewal, not a fresh
              // checkout) may not return last4/brand at all - keep whatever
              // was already on file rather than blanking a still-valid
              // saved card's displayed info with an empty string.
              savedCardLast4: details.cardLast4 || existing?.savedCardLast4 || "",
              savedCardBrand: details.cardBrand || existing?.savedCardBrand || "",
              autoRenewFailCount: 0
            }
          : {})
      },
      create: {
        id: `sub-${payment.tenantId}`,
        tenantId: payment.tenantId,
        companyName: owner?.name || payment.tenantId,
        ownerName: owner?.name || payment.tenantId,
        ownerEmail: owner?.email || "",
        plan: payment.planName || "باقة البداية",
        status: "نشط",
        employeeLimit: payment.planName ? payment.planEmployeeLimit : 1,
        amount: amountSar,
        billingCycle,
        renewalAt: period.periodEnd,
        createdAt: now,
        updatedAt: nowTimestamp(),
        ...(allowAutoRenewEnroll && isAutoRenewEnabled() && details?.cardToken
          ? { autoRenewEnabled: 1, savedCardToken: encryptSecret(details.cardToken), savedCardLast4: details.cardLast4 || "", savedCardBrand: details.cardBrand || "" }
          : {})
      }
    });

    // Marketing message allowance included with the plan - credited every
    // time a subscription payment on it confirms (initial signup, renewal,
    // or a plan change), scaled by 12 for an annual payment since that buys
    // a full year upfront. Admin-issued invoices carry no planName and
    // don't touch this - only a real plan payment does.
    // A plan with no campaigns section (the individuals plan) carries no marketing balance.
    if (payment.planName && !isViewLockedForPlan(payment.planName, "campaigns")) {
      const creditMessages = isUnlimitedMessageQuota(payment.planMessageQuota)
        ? UNLIMITED_MESSAGE_CREDIT
        : payment.planMessageQuota * paidMonths;
      if (creditMessages > 0) {
        // The plan's allowance replaces what was left of the last one; credit that was bought or added by hand stays (lib/message-credit.ts).
        const bought = await boughtEver(tx, payment.tenantId, "whatsapp");
        await updateCredit({
          read: async () => {
            const row = await tx.campaignBalance.findUnique({ where: { tenantId: payment.tenantId } });
            return row ? { balance: row.balance, purchased: row.purchasedBalance } : null;
          },
          swap: async (previous, next) => (await tx.campaignBalance.updateMany({
            where: { tenantId: payment.tenantId, balance: previous.balance, purchasedBalance: previous.purchased },
            data: { balance: next.balance, purchasedBalance: next.purchased, lastTopUpAmount: creditMessages, updatedAt: now }
          })).count === 1,
          insert: async (next) => { await tx.campaignBalance.create({ data: { tenantId: payment.tenantId, balance: next.balance, purchasedBalance: next.purchased, lastTopUpAmount: creditMessages, updatedAt: now } }); }
        }, (previous) => renewPlanCredit({ ...previous, boughtEver: bought, allowance: creditMessages }));
        await rearmLowBalanceAlerts(tx, payment.tenantId);
      }
    }

    const paidPlanRow = payment.planName ? await tx.plan.findUnique({ where: { name: payment.planName }, select: { emailQuota: true } }) : null;
    const emailCredits = payment.planName ? emailPromotionCreditsForPlan(payment.planName, paidPlanRow?.emailQuota) * paidMonths : 0;
    if (emailCredits > 0) {
      const boughtEmail = await boughtEver(tx, payment.tenantId, "email");
      await updateCredit({
        read: async () => {
          const row = await tx.emailCampaignBalance.findUnique({ where: { tenantId: payment.tenantId } });
          return row ? { balance: row.balance, purchased: row.purchasedBalance } : null;
        },
        swap: async (previous, next) => (await tx.emailCampaignBalance.updateMany({
          where: { tenantId: payment.tenantId, balance: previous.balance, purchasedBalance: previous.purchased },
          data: { balance: next.balance, purchasedBalance: next.purchased, updatedAt: now }
        })).count === 1,
        insert: async (next) => { await tx.emailCampaignBalance.create({ data: { tenantId: payment.tenantId, balance: next.balance, purchasedBalance: next.purchased, updatedAt: now } }); }
      }, (previous) => renewPlanCredit({ ...previous, boughtEver: boughtEmail, allowance: emailCredits }));
    }

    await confirmPromoCodeUsage(tx, payment.id, `sub-${payment.tenantId}`);
    return { ...period, previousPlan: existing?.plan || "" };
  });

  if (!result) return { activated: false };
  invalidateTenantSubscriptionRow(payment.tenantId);
  // A plan change the team scheduled for this renewal is done once its plan is paid.
  await clearScheduledPlanIfPaid(payment.tenantId, payment.planName).catch(() => null);
  return { activated: true, periodStart: result.periodStart, periodEnd: result.periodEnd, previousPlan: result.previousPlan, newPlan: payment.planName };
}

/**
 * Campaign-message counterpart of applyConfirmedSubscriptionPayment: marks
 * the CampaignPayment completed and credits the balance it bought (email
 * credit for a "pay-email-" row, WhatsApp messages otherwise) - the ONLY
 * place a paid top-up turns into sendable messages. Idempotent via
 * the same compare-and-swap claim, so a redelivered webhook can't double
 * credit. Also records the top-up as the new 100% baseline for the
 * low-balance alerts (50%/20%/5%), which previously only happened for manual
 * admin top-ups and never for real paid ones.
 */
export async function applyConfirmedCampaignPayment(paymentId: string, details?: GatewayPaymentDetails): Promise<{ credited: boolean; messages: number }> {
  const payment = await prisma.campaignPayment.findUnique({ where: { id: paymentId } });
  if (!payment) return { credited: false, messages: 0 };
  // Email credit shares this table; the id is what tells the two balances apart.
  const isEmail = payment.id.startsWith("pay-email-");
  if (isEmail) await ensureEmailPromotionsSchema();

  if (isStoragePaymentId(payment.id)) await ensureStorageAddonTable();

  const credited = await prisma.$transaction(async (tx) => {
    const now = new Date().toISOString();
    const claimed = await tx.campaignPayment.updateMany({
      where: { id: payment.id, status: { not: PAYMENT_STATUS.completed } },
      data: {
        status: PAYMENT_STATUS.completed,
        completedAt: now,
        failedAt: "",
        ...gatewayColumns({ ...details, gatewayStatus: details?.gatewayStatus ?? "paid", failureReason: "" })
      }
    });
    if (claimed.count !== 1) return false;
    // A storage payment adds its space, and no message balance is touched.
    if (isStoragePaymentId(payment.id)) {
      await activateStorage(tx, payment.tenantId, payment.metadataJson);
      return true;
    }
    const addBought = (previous: CreditState) => addPurchasedCredit({ ...previous, messages: payment.messages });
    await (isEmail ? updateCredit({
      read: async () => {
        const row = await tx.emailCampaignBalance.findUnique({ where: { tenantId: payment.tenantId } });
        return row ? { balance: row.balance, purchased: row.purchasedBalance } : null;
      },
      swap: async (previous, next) => (await tx.emailCampaignBalance.updateMany({
        where: { tenantId: payment.tenantId, balance: previous.balance, purchasedBalance: previous.purchased },
        data: { balance: next.balance, purchasedBalance: next.purchased, updatedAt: now }
      })).count === 1,
      insert: async (next) => { await tx.emailCampaignBalance.create({ data: { tenantId: payment.tenantId, balance: next.balance, purchasedBalance: next.purchased, updatedAt: now } }); }
    }, addBought) : updateCredit({
      read: async () => {
        const row = await tx.campaignBalance.findUnique({ where: { tenantId: payment.tenantId } });
        return row ? { balance: row.balance, purchased: row.purchasedBalance } : null;
      },
      swap: async (previous, next) => (await tx.campaignBalance.updateMany({
        where: { tenantId: payment.tenantId, balance: previous.balance, purchasedBalance: previous.purchased },
        data: { balance: next.balance, purchasedBalance: next.purchased, lastTopUpAmount: payment.messages, updatedAt: now }
      })).count === 1,
      insert: async (next) => { await tx.campaignBalance.create({ data: { tenantId: payment.tenantId, balance: next.balance, purchasedBalance: next.purchased, lastTopUpAmount: payment.messages, updatedAt: now } }); }
    }, addBought));
    if (!isEmail) await rearmLowBalanceAlerts(tx, payment.tenantId);
    // A promo code used on this top-up becomes a completed use.
    await confirmPromoCodeUsage(tx, payment.id, "");
    return true;
  });

  if (credited && isStoragePaymentId(payment.id)) await refreshOpenCheckouts(payment.tenantId);

  return { credited, messages: credited ? payment.messages : 0 };
}

const paymentWhat = (kind: PaymentKind, id: string) => (kind === "subscription" ? "اشتراك" : isStoragePaymentId(id) ? "مساحة تخزين" : "شحن رسائل");

/**
 * Records a non-success outcome from the gateway on a payment row.
 *
 * - "failed"/"expired" only ever move a PENDING row (a completed payment
 *   can't retroactively fail).
 * - "refunded" only ever moves a COMPLETED row, and does NOT revoke the
 *   subscription/balance automatically - it raises an admin alert instead,
 *   so a human decides whether to suspend the tenant or claw back credit.
 *
 * Returns whether a row actually changed, so callers can skip logging for
 * redelivered events.
 */
export async function markPaymentOutcome(
  kind: PaymentKind,
  paymentId: string,
  outcome: "failed" | "expired" | "refunded",
  details?: GatewayPaymentDetails
): Promise<{ changed: boolean }> {
  const now = new Date().toISOString();
  const nextStatus = outcome === "failed" ? PAYMENT_STATUS.failed : outcome === "expired" ? PAYMENT_STATUS.expired : PAYMENT_STATUS.refunded;
  const fromStatus = outcome === "refunded" ? PAYMENT_STATUS.completed : PAYMENT_STATUS.pending;
  const data = {
    status: nextStatus,
    ...(outcome === "refunded" ? {} : { failedAt: now }),
    ...gatewayColumns(details)
  };

  // A quote's payment is owed until it is paid: a declined card or a lapsed attempt leaves it waiting on the client's link.
  if (outcome !== "refunded" && isQuotePaymentId(paymentId)) return { changed: false };

  const result = kind === "subscription"
    ? await prisma.subscriptionPayment.updateMany({ where: { id: paymentId, status: fromStatus }, data })
    : await prisma.campaignPayment.updateMany({ where: { id: paymentId, status: fromStatus }, data });
  const changed = result.count === 1;

  if (changed && outcome === "refunded" && isStoragePaymentId(paymentId)) {
    const refunded = await prisma.campaignPayment.findUnique({ where: { id: paymentId } });
    if (refunded) await removeStorage(refunded.tenantId, refunded.metadataJson);
  }

  if (changed && outcome === "refunded") {
    const payment = kind === "subscription"
      ? await prisma.subscriptionPayment.findUnique({ where: { id: paymentId } })
      : await prisma.campaignPayment.findUnique({ where: { id: paymentId } });
    if (payment) {
      await logAdminAction(
        payment.tenantId,
        await getTenantCompanyName(payment.tenantId),
        `تم استرداد دفعة ${paymentWhat(kind, payment.id)} بقيمة ${payment.amount} ر.س عبر بوابة الدفع (${payment.moyasarId}). راجع حالة الحساب وقرر تعليق الاشتراك أو خصم الرصيد يدويًا.`,
        "تنبيه"
      );
    }
  }

  if (changed && (outcome === "failed" || outcome === "expired")) {
    await releasePromoCodeUsage(paymentId, outcome);
  }

  return { changed };
}

/**
 * Applies a verified Moyasar invoice status to one of our payment rows.
 * Shared by the live webhooks and the cron reconciler so both record the
 * same statuses, gateway details and side effects (activation / credit /
 * admin log). `invoiceStatus` MUST come from fetchMoyasarInvoice, never from
 * a webhook body. Returns what happened for logging.
 */
export async function applyVerifiedGatewayOutcome(
  kind: PaymentKind,
  paymentId: string,
  invoiceStatus: string,
  details?: GatewayPaymentDetails,
  // Defaults to false: only a caller with a real, explicit consent signal
  // (app/api/billing/confirm-payment, with the client's own enableAutoRenew)
  // should ever pass true. The cron reconciler below has no such signal and
  // must never enroll a card just because Moyasar's response happened to
  // include a token.
  allowAutoRenewEnroll = false
): Promise<{ outcome: "completed" | "failed" | "expired" | "refunded" | "pending"; changed: boolean; previousPlan?: string; newPlan?: string }> {
  const mapped = mapMoyasarInvoiceStatus(invoiceStatus);
  if (!mapped) return { outcome: "pending", changed: false };
  if (mapped === "completed") {
    if (kind === "subscription") {
      const { activated, previousPlan, newPlan, periodStart, periodEnd } = await applyConfirmedSubscriptionPayment(paymentId, details, allowAutoRenewEnroll);
      if (activated && isQuotePaymentId(paymentId)) await (await import("./quotes/provision")).settleQuoteCardPayment(paymentId, `${periodStart ?? ""} → ${periodEnd ?? ""}`);
      return { outcome: "completed", changed: activated, previousPlan, newPlan };
    }
    const { credited } = await applyConfirmedCampaignPayment(paymentId, details);
    if (credited && isQuotePaymentId(paymentId)) await (await import("./quotes/provision")).settleQuoteCardPayment(paymentId);
    return { outcome: "completed", changed: credited };
  }
  const { changed } = await markPaymentOutcome(kind, paymentId, mapped, details);
  return { outcome: mapped, changed };
}

type PendingRow = { id: string; tenantId: string; amount: number; amountHalalas: number; moyasarId: string; gatewayStatus: string };

/** Marks a row whose paid amount differs from ours, so the admin is told once and not on every cron run. */
const AMOUNT_MISMATCH = "amount_mismatch";

/** Leaves the row unpaid for a person to check: money was taken, but not the amount this row asks for. */
async function reportAmountMismatch(kind: PaymentKind, payment: PendingRow, gatewayId: string, gatewayAmount: number) {
  if (payment.gatewayStatus === AMOUNT_MISMATCH) return;
  const update = { where: { id: payment.id }, data: { gatewayStatus: AMOUNT_MISMATCH } };
  if (kind === "subscription") await prisma.subscriptionPayment.update(update);
  else await prisma.campaignPayment.update(update);
  await logAdminAction(
    payment.tenantId,
    await getTenantCompanyName(payment.tenantId),
    `تعارض مبلغ أثناء المطابقة الآلية: دفعة Moyasar ${gatewayId} بقيمة ${gatewayAmount} هللة بينما الدفعة المسجلة ${expectedHalalas(payment)} هللة. لم يتم تفعيل أي مزايا - تحقق يدويًا.`,
    "خطأ"
  );
}

/**
 * Looks for a paid card payment made for this row and applies it. "none" means Moyasar answered and nothing is paid;
 * "unknown" means it could not be asked, so the row must be left as it is.
 */
async function applyPaidCardPayment(kind: PaymentKind, payment: PendingRow): Promise<"completed" | "mismatch" | "none" | "unknown"> {
  const { findMoyasarPaymentsForRow } = await import("./moyasar");
  const found = await findMoyasarPaymentsForRow(payment.id);
  if (!found) return "unknown";
  const paid = found.filter((candidate) => candidate.status === "paid");
  if (!paid.length) return "none";
  const match = paid.find((candidate) => invoiceAmountMatches(candidate.amount, payment));
  if (!match) {
    await reportAmountMismatch(kind, payment, paid[0].id, paid[0].amount);
    return "mismatch";
  }

  // As the confirm routes do: the row remembers the payment that funded it, so that payment can fund no other row.
  const update = { where: { id: payment.id }, data: { moyasarId: match.id } };
  if (kind === "subscription") await prisma.subscriptionPayment.update(update);
  else await prisma.campaignPayment.update(update);
  const { changed } = await applyVerifiedGatewayOutcome(kind, payment.id, match.status, summarizeMoyasarPayment(match));
  if (changed) {
    await logAdminAction(
      payment.tenantId,
      await getTenantCompanyName(payment.tenantId),
      `تم تأكيد دفعة ${paymentWhat(kind, payment.id)} بقيمة ${payment.amount} ر.س تلقائيًا من Moyasar، لأن متصفح العميل لم يرجع بعد الدفع.`
    );
  }
  return "completed";
}

/** Long enough for a normal checkout to confirm itself first. */
const PAID_CHECK_AFTER_MS = 2 * 60 * 1000;
const PAID_CHECK_LIMIT = 40;
const PAID_CHECK_BUDGET_MS = 12_000;

/**
 * Card payments are confirmed by the customer's browser when it returns from the bank. When it never returns (tab
 * closed, connection lost) the money is taken and the row stays pending, so each cron run asks Moyasar about recent
 * pending rows. It only ever completes a paid row: failing or expiring one is left to reconcileStalePendingPayments.
 */
export async function confirmPaidPendingPayments(): Promise<{ checked: number; confirmed: number }> {
  const before = new Date(Date.now() - PAID_CHECK_AFTER_MS).toISOString();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  // A quote's payment is owed until it is paid, so its age says nothing about when it was paid.
  const recent = (quotePrefix: string) => ({ OR: [{ createdAt: { gte: since } }, { id: { startsWith: quotePrefix } }] });
  const [subscriptions, topUps] = await Promise.all([
    prisma.subscriptionPayment.findMany({
      where: { status: PAYMENT_STATUS.pending, createdAt: { lt: before }, gateway: { notIn: [PAYMENT_GATEWAY.shopify, PAYMENT_GATEWAY.salla] }, ...recent("sub-pay-quote-") },
      orderBy: { createdAt: "desc" },
      take: PAID_CHECK_LIMIT
    }),
    prisma.campaignPayment.findMany({
      where: { status: PAYMENT_STATUS.pending, createdAt: { lt: before }, ...recent("cpay-quote-") },
      orderBy: { createdAt: "desc" },
      take: PAID_CHECK_LIMIT
    })
  ]);
  const queue: Array<{ kind: PaymentKind; payment: PendingRow & { createdAt: string } }> = [
    ...topUps.map((payment) => ({ kind: "campaign_topup" as const, payment })),
    ...subscriptions.map((payment) => ({ kind: "subscription" as const, payment }))
  ].sort((a, b) => b.payment.createdAt.localeCompare(a.payment.createdAt));

  const deadline = Date.now() + PAID_CHECK_BUDGET_MS;
  let checked = 0;
  let confirmed = 0;
  const worker = async () => {
    while (queue.length && Date.now() < deadline) {
      const { kind, payment } = queue.shift()!;
      checked += 1;
      const result = await applyPaidCardPayment(kind, payment).catch((error) => {
        console.error(`Checking pending payment ${payment.id} failed`, error);
        return "unknown" as const;
      });
      if (result === "completed") confirmed += 1;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { checked, confirmed };
}

/**
 * Safety net behind the Moyasar webhooks: sweeps SubscriptionPayment/
 * CampaignPayment rows still "قيد الانتظار" past staleAfterMs and asks
 * Moyasar directly what actually happened to each one, rather than leaving
 * them stuck forever if a webhook delivery was ever missed or misrouted.
 * A row Moyasar confirms paid gets applied exactly like a live webhook
 * would; anything else (failed/canceled/still genuinely unpaid after this
 * long) is marked "منتهي الصلاحية" so it stops counting as outstanding
 * revenue, with an admin-log alert either way so this doesn't happen
 * silently.
 */
export async function reconcileStalePendingPayments(staleAfterMs = 24 * 60 * 60 * 1000) {
  const { fetchMoyasarInvoice, fetchMoyasarPayment, summarizeMoyasarInvoice } = await import("./moyasar");
  const cutoff = new Date(Date.now() - staleAfterMs).toISOString();
  let reconciled = 0;
  let expired = 0;
  let failed = 0;

  const reconcileOne = async (kind: PaymentKind, payment: PendingRow) => {
    // Only real Moyasar ids can be asked about. Dev-simulator ("test_"),
    // Stripe ("stripe_test_") and manual rows have nothing to verify against,
    // so past the stale window they simply expire.
    const isMoyasarId = payment.moyasarId && !payment.moyasarId.startsWith("test_") && !payment.moyasarId.startsWith("stripe_test_");
    // A row can hold either a hosted-invoice id (admin-created charges) or a
    // raw Payment id (the embedded checkout writes the Payment id straight
    // into moyasarId once on_completed fires, even for a still-pending row
    // awaiting out-of-band 3-D Secure - see confirm-payment routes). There is
    // no reliable way to tell which from the id alone, so try invoice first
    // and fall back to a direct Payment lookup rather than treating a 404
    // here as "this payment doesn't exist".
    const invoice = isMoyasarId ? await fetchMoyasarInvoice(payment.moyasarId) : null;
    const moyasarPayment = isMoyasarId && !invoice ? await fetchMoyasarPayment(payment.moyasarId) : null;
    const gatewayAmount = invoice?.amount ?? moyasarPayment?.amount;
    const gatewayStatus = invoice?.status ?? moyasarPayment?.status;

    if (gatewayAmount !== undefined && !invoiceAmountMatches(gatewayAmount, payment)) {
      await reportAmountMismatch(kind, payment, invoice?.id ?? moyasarPayment?.id ?? "", gatewayAmount);
      return;
    }

    // Before giving up on a row, look for a card payment the browser never reported. If Moyasar cannot be asked now,
    // the row waits for the next run: expiring it could throw away a payment the customer made.
    if (gatewayStatus !== "paid") {
      const cardPayment = await applyPaidCardPayment(kind, payment);
      if (cardPayment === "completed") reconciled += 1;
      if (cardPayment !== "none") return;
    }

    const status = gatewayStatus && mapMoyasarInvoiceStatus(gatewayStatus) ? gatewayStatus : "expired";
    const details = invoice
      ? summarizeMoyasarInvoice(invoice)
      : moyasarPayment
        ? summarizeMoyasarPayment(moyasarPayment)
        : { gatewayStatus: "expired", failureReason: "لم يُستكمل الدفع خلال المهلة" };
    const { outcome, changed } = await applyVerifiedGatewayOutcome(kind, payment.id, status, details);
    if (!changed) return;

    if (outcome === "completed") {
      reconciled += 1;
      await logAdminAction(
        payment.tenantId,
        await getTenantCompanyName(payment.tenantId),
        `تمت مطابقة دفعة ${paymentWhat(kind, payment.id)} متأخرة بقيمة ${payment.amount} ر.س بعد تحقق آلي من Moyasar (لم يصل الويبهوك في وقته).`,
        "تنبيه"
      );
    } else if (outcome === "failed") {
      failed += 1;
    } else {
      expired += 1;
    }
  };

  const stalePayments = await prisma.subscriptionPayment.findMany({
    // Shopify checkouts are settled from Shopify's own record (settleStaleShopifyCheckouts in lib/shopify-billing.ts).
    where: { status: PAYMENT_STATUS.pending, createdAt: { lt: cutoff }, gateway: { notIn: [PAYMENT_GATEWAY.shopify, PAYMENT_GATEWAY.salla] } },
    take: 50
  });
  for (const payment of stalePayments) if (!isUntriedQuotePayment(payment)) await reconcileOne("subscription", payment);

  const staleCampaignPayments = await prisma.campaignPayment.findMany({
    where: { status: PAYMENT_STATUS.pending, createdAt: { lt: cutoff } },
    take: 50
  });
  for (const payment of staleCampaignPayments) if (!isUntriedQuotePayment(payment)) await reconcileOne("campaign_topup", payment);

  return { reconciled, expired, failed };
}

/** A quote nobody has tried to pay by card has nothing to ask the gateway about, and it does not lapse. */
const isUntriedQuotePayment = (payment: { id: string; moyasarId: string }) => isQuotePaymentId(payment.id) && !payment.moyasarId;

/** The halalas we expect the gateway to have charged for a payment row. */
export function expectedHalalas(payment: { amount: number; amountHalalas: number }) {
  return payment.amountHalalas > 0 ? payment.amountHalalas : Math.round(payment.amount * 100);
}

/**
 * A paid invoice only activates benefits when the amount Moyasar actually
 * collected matches what we staged. Invoices are created by us with a fixed
 * amount, so a mismatch means a tampered/mismatched record - never apply it
 * silently.
 */
export function invoiceAmountMatches(invoiceAmountHalalas: number, payment: { amount: number; amountHalalas: number }) {
  if (!Number.isFinite(invoiceAmountHalalas) || invoiceAmountHalalas <= 0) return false;
  return invoiceAmountHalalas === expectedHalalas(payment);
}

/** Shared wording for a completed subscription payment - distinguishes a plan change (upgrade/downgrade) from a same-plan renewal, used by both the client-confirmed checkout path and the Moyasar webhook. */
export function subscriptionPaymentLogMessage(amount: number, method: string, previousPlan?: string, newPlan?: string) {
  const base = `تم استلام دفعة اشتراك بقيمة ${amount} ر.س عبر Moyasar${method}`;
  if (previousPlan && newPlan && previousPlan !== newPlan) {
    return `${base}، وتمت ترقية الباقة من "${previousPlan}" إلى "${newPlan}".`;
  }
  return `${base}، وتم تجديد الاشتراك.`;
}

export async function logAdminAction(tenantId: string, clientName: string, message: string, level: "معلومة" | "تنبيه" | "خطأ" = "معلومة", source = "لوحة الأدمن", id = `log-${randomUUID()}`) {
  // The created_at column is added by ensureSchema; make sure it is there before the first write.
  await ensureSchema();
  await prisma.adminLog.create({
    data: {
      id,
      at: nowTimestamp(),
      createdAt: new Date().toISOString(),
      clientId: tenantId,
      clientName,
      source,
      level,
      message
    }
  });
}

/**
 * Sends one email at most once per marker, also when two cron runs overlap: the log entry is written first, under an id
 * made from the marker, and the database takes an id only once. Returns whether the email went out.
 */
export async function sendOncePerMarker({ tenantId, clientName, marker, description, send }: { tenantId: string; clientName: string; marker: string; description: string; send: () => Promise<boolean> }): Promise<boolean> {
  const id = `log-${marker.slice(1, -1)}`;
  try {
    await logAdminAction(tenantId, clientName, `${marker} جارٍ إرسال ${description}`, undefined, undefined, id);
  } catch (error) {
    if ((error as { code?: string })?.code !== "P2002") throw error;
    return false;
  }
  let delivered = false;
  try {
    delivered = await send();
  } catch (error) {
    // Give the claim back so the next run tries again.
    await prisma.adminLog.deleteMany({ where: { id } });
    throw error;
  }
  // updateMany: a top-up that lands while the mail is going out releases the low-balance ids (lib/message-credit.ts).
  await prisma.adminLog.updateMany({ where: { id }, data: { message: `${marker} ${delivered ? "تم إرسال" : "تعذر إرسال"} ${description}` } });
  return delivered;
}

// Every admin_logs call site needs the tenant's display name (the table
// only stores it as a denormalized string, not a live join) - this is the
// same subscription.companyName-with-tenantId-fallback lookup every
// existing site already duplicated ad hoc.
export async function getTenantCompanyName(tenantId: string): Promise<string> {
  const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
  return subscription?.companyName || tenantId;
}

// Nearest first: the first stage that matches is the one sent.
const trialReminderStages: Array<{ id: string; withinHours: number }> = [
  { id: "6h", withinHours: 6 },
  { id: "24h", withinHours: 24 }
];

/**
 * Nudges trial accounts toward converting before they expire. Runs off the
 * existing cron trigger rather than a new schedule; dedup uses admin_logs
 * itself (tagged with a [trial-reminder-*] marker) instead of a new DB
 * column, so a subscription only gets each stage's email once regardless of
 * how often the cron fires.
 */
export async function sendTrialEndingReminders(baseUrl: string) {
  const { sendTrialEndingEmail } = await import("./email");
  const { getTenantBranding } = await import("./tenant-branding");
  // A project's copy of the plan is never reminded, renewed or charged on its own: the account's subscription is.
  const projectChildren = await projectChildTenantIds();
  const trialSubscriptions = (await prisma.subscription.findMany({ where: { status: "تجربة" } })).filter((row) => !projectChildren.has(row.tenantId));
  const now = Date.now();
  let sent = 0;

  for (const subscription of trialSubscriptions) {
    const msLeft = new Date(subscription.renewalAt).getTime() - now;
    if (!Number.isFinite(msLeft) || msLeft <= 0) continue;
    const hoursLeft = msLeft / 3_600_000;
    const stage = trialReminderStages.find((candidate) => hoursLeft <= candidate.withinHours);
    if (!stage) continue;

    const marker = `[trial-reminder-${stage.id}:${subscription.tenantId}]`;
    const alreadySent = await prisma.adminLog.findFirst({ where: { clientId: subscription.tenantId, message: { contains: marker } } });
    if (alreadySent) continue;

    const owner = await prisma.userAccount.findFirst({
      where: { tenantId: subscription.tenantId, role: "مالك الحساب" },
      orderBy: { createdAt: "asc" }
    });

    const delivered = await sendOncePerMarker({
      tenantId: subscription.tenantId,
      clientName: subscription.companyName,
      marker,
      description: `تذكير بانتهاء التجربة (${Math.max(1, Math.round(hoursLeft))} ساعة متبقية) ${owner?.email ? `إلى ${owner.email}` : "- لا يوجد بريد مالك حساب"}`,
      send: async () => {
        if (!owner?.email) return false;
        const branding = await getTenantBranding(subscription.tenantId);
        return sendTrialEndingEmail({
          to: owner.email,
          name: subscription.ownerName || owner.name,
          hoursLeft: Math.max(1, Math.round(hoursLeft)),
          billingUrl: `${baseUrl}/billing`,
          branding: { name: branding.name, color: branding.color }
        });
      }
    });
    if (delivered) sent += 1;
  }

  return { sent };
}

/** Only trials that ended recently get the follow-up, so old expired trials are never mass-emailed. */
const TRIAL_FOLLOW_UP_WINDOW_MS = 3 * 24 * 3_600_000;

/**
 * One friendly email to the owner once a trial has ended without a subscription: how was it, and an offer of
 * help or a meeting. Deduped with an admin_logs marker, like the reminders above.
 */
export async function sendTrialEndedFollowUps(baseUrl: string) {
  const { sendTrialEndedEmail } = await import("./email");
  const { getTenantBranding } = await import("./tenant-branding");
  const projectChildren = await projectChildTenantIds();
  const trialSubscriptions = (await prisma.subscription.findMany({ where: { status: "تجربة" } })).filter((row) => !projectChildren.has(row.tenantId));
  const now = Date.now();
  let sent = 0;

  for (const subscription of trialSubscriptions) {
    const endedAgo = now - new Date(subscription.renewalAt).getTime();
    if (!Number.isFinite(endedAgo) || endedAgo <= 0 || endedAgo > TRIAL_FOLLOW_UP_WINDOW_MS) continue;
    const marker = `[trial-ended:${subscription.tenantId}]`;
    if (await prisma.adminLog.findFirst({ where: { clientId: subscription.tenantId, message: { contains: marker } } })) continue;

    const owner = await prisma.userAccount.findFirst({ where: { tenantId: subscription.tenantId, role: "مالك الحساب" }, orderBy: { createdAt: "asc" } });
    const delivered = await sendOncePerMarker({
      tenantId: subscription.tenantId,
      clientName: subscription.companyName,
      marker,
      description: `رسالة متابعة بعد انتهاء التجربة ${owner?.email ? `إلى ${owner.email}` : "- لا يوجد بريد مالك حساب"}`,
      send: async () => {
        if (!owner?.email) return false;
        const branding = await getTenantBranding(subscription.tenantId);
        return sendTrialEndedEmail({ to: owner.email, name: subscription.ownerName || owner.name, billingUrl: `${baseUrl}/billing`, branding: { name: branding.name, color: branding.color } });
      }
    });
    if (delivered) sent += 1;
  }
  return { sent };
}

// Nearest first, as above.
const renewalReminderStages: Array<{ id: string; withinDays: number }> = [
  { id: "1d", withinDays: 1 },
  { id: "3d", withinDays: 3 }
];

/**
 * Nudges paying (status "نشط") accounts toward renewing before renewalAt
 * lapses. There is no auto-charge today - renewal is the owner returning to
 * /billing themselves - so this is the only warning a paying customer gets
 * before going overdue, mirroring sendTrialEndingReminders' stage/dedup
 * pattern but for the paid-subscription case (pre-launch audit finding).
 */
export async function sendSubscriptionRenewalReminders(baseUrl: string) {
  const { sendSubscriptionRenewalEmail } = await import("./email");
  const { getTenantBranding } = await import("./tenant-branding");
  // Auto-renew subscriptions get charged automatically instead (see
  // attemptAutoRenewals) - a "please renew manually" nudge would be
  // confusing noise for them.
  const projectChildren = await projectChildTenantIds();
  const activeSubscriptions = (await prisma.subscription.findMany({ where: { status: "نشط", cancelledAt: "", autoRenewEnabled: 0 } })).filter((row) => !projectChildren.has(row.tenantId));
  const now = Date.now();
  let sent = 0;

  for (const subscription of activeSubscriptions) {
    const renewalTime = new Date(subscription.renewalAt).getTime();
    const msLeft = renewalTime - now;
    if (!Number.isFinite(msLeft) || msLeft <= 0) continue;
    const daysLeft = msLeft / 86_400_000;
    const stage = renewalReminderStages.find((candidate) => daysLeft <= candidate.withinDays);
    if (!stage) continue;

    // The renewal date is part of the marker, so every period gets its own reminders.
    const marker = `[renewal-reminder-${stage.id}:${subscription.tenantId}:${isoDate(new Date(renewalTime))}]`;
    // Reminders sent before the marker carried the date: a recent one was for this same renewal.
    const undated = { message: { contains: `[renewal-reminder-${stage.id}:${subscription.tenantId}]` }, createdAt: { gte: new Date(now - stage.withinDays * 86_400_000).toISOString() } };
    const alreadySent = await prisma.adminLog.findFirst({ where: { clientId: subscription.tenantId, OR: [{ message: { contains: marker } }, undated] } });
    if (alreadySent) continue;
    // Shopify renews these by itself (lib/shopify-billing.ts), so there is nothing to pay manually.
    const { isShopifyBilled } = await import("./shopify-billing");
    if (await isShopifyBilled(subscription.tenantId)) continue;
    // Salla bills these itself and tells us when a period renews.
    if (await (await import("./salla-billing")).isSallaBilled(subscription.tenantId)) continue;

    const owner = await prisma.userAccount.findFirst({
      where: { tenantId: subscription.tenantId, role: "مالك الحساب" },
      orderBy: { createdAt: "asc" }
    });

    const delivered = await sendOncePerMarker({
      tenantId: subscription.tenantId,
      clientName: subscription.companyName,
      marker,
      description: `تذكير بتجديد الاشتراك (${Math.max(1, Math.round(daysLeft))} يوم متبقٍ) ${owner?.email ? `إلى ${owner.email}` : "- لا يوجد بريد مالك حساب"}`,
      send: async () => {
        if (!owner?.email) return false;
        const branding = await getTenantBranding(subscription.tenantId);
        return sendSubscriptionRenewalEmail({
          to: owner.email,
          name: subscription.ownerName || owner.name,
          daysLeft: Math.max(1, Math.round(daysLeft)),
          renewalDate: isoDate(new Date(renewalTime)),
          billingUrl: `${baseUrl}/billing`,
          branding: { name: branding.name, color: branding.color }
        });
      }
    });
    if (delivered) sent += 1;
  }

  return { sent };
}

/** Consecutive failures before auto-renew disables itself and stops retrying a dead card. */
const AUTO_RENEW_MAX_FAILURES = 3;
/** The cron runs every few minutes; a declined card is only tried again after this long. */
const AUTO_RENEW_RETRY_MS = 24 * 3_600_000;

/**
 * Charges every due, opted-in subscription's saved card - the only place
 * that actually happens automatically (everything else in this app is the
 * owner manually returning to /billing). Runs off the same cron as the
 * reminder emails. Each attempt stages a real SubscriptionPayment row
 * first so it shows up in the normal payment history/invoices exactly like
 * a self-serve checkout would, and reuses applyConfirmedSubscriptionPayment
 * for activation so the two paths can never drift apart.
 */
export async function attemptAutoRenewals(baseUrl: string) {
  // Emergency kill switch (AUTO_RENEW_DISABLED=1) - chargeSavedCard already
  // refuses individually, but skip the whole due-subscriptions scan and
  // pending-payment-row churn entirely while it's set.
  if (!isAutoRenewEnabled()) return { charged: 0, failed: 0 };
  const { sendSubscriptionRenewalFailedEmail } = await import("./email");
  const { getTenantBranding } = await import("./tenant-branding");
  const now = new Date();
  const dueSubscriptions = await prisma.subscription.findMany({
    where: {
      status: "نشط",
      cancelledAt: "",
      autoRenewEnabled: 1,
      savedCardToken: { not: "" },
      renewalAt: { lte: now.toISOString() },
      autoRenewFailCount: { lt: AUTO_RENEW_MAX_FAILURES }
    },
    // Capped like every other query in this cron route - an unbounded scan
    // making one real external Moyasar call per row would let a growing
    // auto-renew base starve the rest of the cron's unrelated work inside
    // its fixed time budget. Any subscription left over is still "due" and
    // gets picked up on the next run.
    // Fewest failures first, so rows waiting out a retry never crowd out fresh renewals.
    orderBy: { autoRenewFailCount: "asc" },
    take: 50
  });

  let charged = 0;
  let failed = 0;

  const renewOne = async (subscription: (typeof dueSubscriptions)[number]) => {
    // A plan change the platform team scheduled for this renewal wins over the current plan and cycle.
    const scheduled = await getScheduledPlan(subscription.tenantId).catch(() => null);
    const plan = await prisma.plan.findFirst({ where: { name: scheduled?.planName ?? subscription.plan, active: 1 } });
    if (!plan) {
      // A deactivated/renamed plan must fail loudly like any other charge
      // failure, not vanish silently - otherwise the subscription gets
      // neither an auto-charge nor a manual-renewal reminder (which
      // sendSubscriptionRenewalReminders skips for autoRenewEnabled
      // subscriptions) ever again.
      const failCount = subscription.autoRenewFailCount + 1;
      const disableAutoRenew = failCount >= AUTO_RENEW_MAX_FAILURES;
      await prisma.subscription.update({
        where: { tenantId: subscription.tenantId },
        data: {
          autoRenewFailCount: failCount,
          ...(disableAutoRenew ? { autoRenewEnabled: 0, savedCardToken: "", savedCardLast4: "", savedCardBrand: "" } : {})
        }
      });
      failed += 1;
      await logAdminAction(
        subscription.tenantId,
        subscription.companyName,
        `[auto-renew] فشل التجديد التلقائي (محاولة ${failCount}/${AUTO_RENEW_MAX_FAILURES})${disableAutoRenew ? " - تم إيقاف التجديد التلقائي" : ""}: الباقة "${subscription.plan}" غير متاحة حاليًا.`,
        "خطأ"
      );
      return;
    }

    // Deterministic id, not randomUUID(): two overlapping cron runs (a
    // slow-response retry, an overlapping manual trigger) racing on the
    // same due subscription both try to create this exact row. The
    // database's own primary-key uniqueness makes the second create throw
    // (caught below), so only one of them ever reaches chargeSavedCard -
    // the actual guard against double-charging the saved card.
    // One id per attempt: a retry after a recorded failure gets its own row,
    // while an attempt with an unknown outcome (fail count unmoved) waits: reconcileStalePendingPayments asks Moyasar
    // about it after a day, and only once it is settled as unpaid does it count as failed and make room for a retry.
    const attemptId = (attempt: number) => `sub-pay-autorenew-${subscription.tenantId}-${subscription.renewalAt}${attempt ? `-retry${attempt}` : ""}`;
    const failedAttempts = subscription.autoRenewFailCount;
    if (failedAttempts > 0) {
      const previous = await prisma.subscriptionPayment.findUnique({ where: { id: attemptId(failedAttempts - 1) } });
      if (previous && now.getTime() - new Date(previous.createdAt).getTime() < AUTO_RENEW_RETRY_MS) return;
    }
    const paymentId = attemptId(failedAttempts);
    const billingCycle: BillingCycle = scheduled?.billingCycle ?? (isBillingCycle(subscription.billingCycle) ? subscription.billingCycle : "شهري");
    // The price agreed with this client (for this plan and cycle) replaces the list price.
    const renewAmount = cyclePriceFor(subscription, plan, billingCycle) + await extraProjectsCharge(subscription.tenantId, billingCycle) + await extraStorageCharge(subscription.tenantId, billingCycle, plan.name);
    const amountHalalas = await chargeHalalas(subscription.tenantId, renewAmount);
    let charge: Awaited<ReturnType<typeof chargeSavedCard>> | null = null;
    try {
      await prisma.subscriptionPayment.create({
        data: {
          id: paymentId,
          tenantId: subscription.tenantId,
          amount: renewAmount,
          amountHalalas,
          status: PAYMENT_STATUS.pending,
          createdAt: now.toISOString(),
          planName: plan.name,
          planEmployeeLimit: plan.employeeLimit,
          planMessageQuota: plan.messageQuota,
          listPrice: renewAmount,
          billingCycle,
          gateway: PAYMENT_GATEWAY.moyasar,
          gatewayStatus: "initiated",
          initiatedBy: "system"
        }
      });
    } catch (error) {
      if ((error as { code?: string })?.code !== "P2002") throw error;
      const earlier = await prisma.subscriptionPayment.findUnique({ where: { id: paymentId } });
      // Claimed by a concurrent run, or its outcome is not known yet.
      if (!earlier || (earlier.status !== PAYMENT_STATUS.failed && earlier.status !== PAYMENT_STATUS.expired)) return;
      charge = { ok: false, error: earlier.failureReason || "لم تكتمل محاولة الدفع السابقة" };
    }

    const metadata = buildPaymentMetadata({
      kind: "subscription",
      tenantId: subscription.tenantId,
      paymentId,
      initiatedBy: "system",
      companyName: subscription.companyName,
      planName: plan.name,
      gateway: PAYMENT_GATEWAY.moyasar
    });
    charge ??= await chargeSavedCard({
      token: decryptSecret(subscription.savedCardToken),
      amountHalalas,
      description: paymentDescription("subscription", { companyName: subscription.companyName, planName: plan.name }),
      metadata
    });
    if (!charge.ok && charge.unknown) return "gateway-down";

    const owner = await prisma.userAccount.findFirst({
      where: { tenantId: subscription.tenantId, role: "مالك الحساب" },
      orderBy: { createdAt: "asc" }
    });

    if (charge.ok && charge.payment.status === "paid") {
      const details = summarizeMoyasarPayment(charge.payment);
      await prisma.subscriptionPayment.update({ where: { id: paymentId }, data: { moyasarId: charge.payment.id } });
      // true: this subscription was only selected by the dueSubscriptions
      // query above because autoRenewEnabled=1 and savedCardToken is already
      // set - consent already happened at enrollment, this just re-affirms
      // it (and resets autoRenewFailCount) on a successful charge.
      const { activated } = await applyConfirmedSubscriptionPayment(paymentId, details, true);
      if (activated) {
        charged += 1;
        await logAdminAction(
          subscription.tenantId,
          subscription.companyName,
          `[auto-renew] تم تجديد الاشتراك تلقائيًا (${billingCycle}) بقيمة ${renewAmount} ر.س + ضريبة القيمة المضافة 15% (الإجمالي ${amountHalalas / 100} ر.س) عبر البطاقة المحفوظة (••••${subscription.savedCardLast4}).`
        );
      }
      return;
    }

    // Declined, expired card, or the account doesn't actually support
    // token charges - either way, never retry silently forever.
    await markPaymentOutcome("subscription", paymentId, "failed", { gateway: PAYMENT_GATEWAY.moyasar, failureReason: charge.ok ? charge.payment.message || "" : charge.error });
    const failCount = subscription.autoRenewFailCount + 1;
    const disableAutoRenew = failCount >= AUTO_RENEW_MAX_FAILURES;
    await prisma.subscription.update({
      where: { tenantId: subscription.tenantId },
      data: {
        autoRenewFailCount: failCount,
        ...(disableAutoRenew ? { autoRenewEnabled: 0, savedCardToken: "", savedCardLast4: "", savedCardBrand: "" } : {})
      }
    });
    failed += 1;

    if (owner?.email) {
      const branding = await getTenantBranding(subscription.tenantId);
      await sendSubscriptionRenewalFailedEmail({
        to: owner.email,
        name: subscription.ownerName || owner.name,
        disabled: disableAutoRenew,
        billingUrl: `${baseUrl}/billing`,
        branding: { name: branding.name, color: branding.color }
      }).catch((error) => console.error("Auto-renew failure email failed", error));
    }

    await logAdminAction(
      subscription.tenantId,
      subscription.companyName,
      `[auto-renew] فشل التجديد التلقائي (محاولة ${failCount}/${AUTO_RENEW_MAX_FAILURES})${disableAutoRenew ? " - تم إيقاف التجديد التلقائي" : ""}: ${charge.ok ? charge.payment.message || "مرفوضة" : charge.error}`,
      "خطأ"
    );
  };

  for (const subscription of dueSubscriptions) {
    // One client's error must not stop the renewals after it. When Moyasar itself does not answer, the rest wait for the next run.
    const outcome = await renewOne(subscription).catch((error) => console.error("Auto-renewal failed", { tenantId: subscription.tenantId, error }));
    if (outcome === "gateway-down") break;
  }

  return { charged, failed };
}

type CreateTenantInput = {
  companyName: string;
  businessType?: string;
  ownerName: string;
  ownerEmail: string;
  plan: string;
  status: string;
  amount: number;
  billingCycle: string;
  renewalAt: string;
  adminName: string;
  /** A price agreed with this client for the plan and cycle above, when it is not the plan's own (riyals, without tax). */
  agreedPrice?: number;
};

/**
 * Resends a fresh 3-day activation link for a tenant whose owner account was
 * never activated (the original link expired, or the first email never
 * arrived) - reuses the SAME tenant/employee/subscription rows from the
 * original signup instead of creating a duplicate. Mirrors what "forgot
 * password" already does for this exact case (see
 * app/api/auth/forgot-password/route.ts) so an abandoned first attempt at
 * this email is never a permanent dead end.
 */
async function resendActivationForUnactivatedAccount(account: { email: string; name: string; tenantId: string }) {
  const activationToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(activationToken).digest("hex");
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 3).toISOString();

  await prisma.$transaction([
    prisma.employeeInvite.deleteMany({ where: { email: account.email } }),
    prisma.employeeInvite.create({
      data: {
        id: `invite-${randomUUID()}`,
        email: account.email,
        tokenHash,
        expiresAt,
        purpose: "employee_activation",
        createdAt: new Date().toISOString()
      }
    })
  ]);

  const origin = process.env.NODE_ENV === "production"
    ? "https://linklysa.io"
    : process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const activationUrl = `${origin.replace(/\/$/, "")}/activate?token=${activationToken}`;
  const inviteDelivery = await sendActivationEmail({ to: account.email, name: account.name, activationUrl });

  const subscription = await prisma.subscription.findUnique({ where: { tenantId: account.tenantId } });
  return { subscription, inviteDelivery, created: false };
}

/**
 * Real onboarding: creates an actual tenant, a real login account (via the
 * same activation-link flow used for inviting employees), and a
 * subscription record. This is the thing the old admin panel never did -
 * it only wrote to a disconnected demo table.
 */
export async function createTenantWithSubscription(input: CreateTenantInput) {
  await ensureSchema();
  const email = input.ownerEmail.trim().toLowerCase();
  if (!isValidEmail(email)) throw new Error("صيغة البريد الإلكتروني غير صحيحة");

  const existingAccount = await prisma.userAccount.findUnique({ where: { email } });
  if (existingAccount) {
    if (existingAccount.passwordHash) throw new Error("هذا البريد الإلكتروني مستخدم بالفعل لحساب آخر على المنصة");
    return resendActivationForUnactivatedAccount(existingAccount);
  }

  const tenantId = `tenant-${randomUUID()}`;
  const employeeId = `emp-${randomUUID()}`;
  const userId = `user-${employeeId}`;
  const planRow = await prisma.plan.findUnique({ where: { name: input.plan } });
  const employeeLimit = planRow?.employeeLimit ?? planEmployeeLimits[input.plan] ?? planEmployeeLimits["باقة النمو"];
  const activationToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(activationToken).digest("hex");
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 3).toISOString();
  const now = nowTimestamp();

  await prisma.$transaction(async (tx) => {
    await tx.userAccount.create({
      data: {
        id: userId,
        name: input.ownerName,
        email,
        passwordHash: "",
        role: "مالك الحساب",
        tenantId,
        createdAt: now
      }
    });

    await tx.employee.create({
      data: {
        id: employeeId,
        name: input.ownerName,
        email,
        role: "مالك الحساب",
        status: "غير متصل",
        permissions: "الكل",
        initial: input.ownerName.slice(0, 1) || "ع",
        tenantId
      }
    });

    await tx.employeeInvite.create({
      data: {
        id: `invite-${randomUUID()}`,
        email,
        tokenHash,
        expiresAt,
        purpose: "employee_activation",
        createdAt: new Date().toISOString()
      }
    });

    await tx.subscription.create({
      data: {
        id: `sub-${tenantId}`,
        tenantId,
        companyName: input.companyName,
        ownerName: input.ownerName,
        ownerEmail: email,
        plan: input.plan,
        status: input.status,
        employeeLimit,
        amount: input.amount,
        billingCycle: input.billingCycle,
        renewalAt: input.renewalAt,
        ...(input.agreedPrice ? { customPrice: Math.round(input.agreedPrice), customPriceCycle: input.billingCycle, customPricePlan: input.plan } : {}),
        createdAt: now,
        updatedAt: now
      }
    });

    // A self-signup (or a store-app install) says what kind of business this is, which shapes its packages.
    const activity = activityOfBusinessType(input.businessType);
    if (activity) await tx.tenantActivity.create({ data: { tenantId, activity, updatedAt: new Date().toISOString(), updatedBy: "signup" } });

    // The leads section ("العملاء المحتملون") is only for real-estate and medical businesses; other types never see it.
    if (input.businessType === "real_estate" || input.businessType === "healthcare") {
      await tx.tenantFeatureGrant.create({
        data: {
          id: `grant-${randomUUID()}`,
          tenantId,
          viewKey: "pipeline",
          grantedBy: "signup-business-type",
          createdAt: now
        }
      });
    }

    await tx.adminLog.create({
      data: {
        id: `log-${randomUUID()}`,
        at: now,
        createdAt: new Date().toISOString(),
        clientId: tenantId,
        clientName: input.companyName,
        source: "لوحة الأدمن",
        level: "معلومة",
        message: `تم إنشاء حساب جديد لعميل "${input.companyName}" بواسطة ${input.adminName}.`
      }
    });
  });

  // A healthcare business starts with the clinic appointments (doctors, time slots, patient files) switched on.
  if (input.businessType === "healthcare") {
    const { saveClinicSettings } = await import("./clinic");
    await saveClinicSettings(tenantId, { enabled: true }).catch((error) => console.error("Could not switch the clinic on at signup", error));
  }

  const origin = process.env.NODE_ENV === "production"
    ? "https://linklysa.io"
    : process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const activationUrl = `${origin.replace(/\/$/, "")}/activate?token=${activationToken}`;
  const inviteDelivery = await sendActivationEmail({ to: email, name: input.ownerName, activationUrl });

  const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
  return { subscription, inviteDelivery, created: true };
}

type OwnerSyncClient = Pick<typeof prisma, "employee" | "subscription">;

/**
 * Keeps the subscription's owner name and email (shown in the admin client page, search and alerts) equal
 * to the workspace owner's current employee record. Called whenever an employee is edited (by the
 * customer or the platform team), so renaming the owner or changing their email shows everywhere.
 */
export async function syncSubscriptionOwner(tenantId: string, client: OwnerSyncClient = prisma): Promise<boolean> {
  const owner = await client.employee.findFirst({ where: { tenantId, role: "مالك الحساب" }, orderBy: { id: "asc" }, select: { name: true, email: true } });
  if (!owner?.email) return false;
  const changed = await client.subscription.updateMany({
    where: { tenantId, OR: [{ ownerName: { not: owner.name } }, { ownerEmail: { not: owner.email } }] },
    data: { ownerName: owner.name, ownerEmail: owner.email, updatedAt: nowTimestamp() }
  });
  return changed.count > 0;
}

let ownersSyncedThisProcess = false;
/** One pass over every workspace, once per server process: corrects owner details edited before the sync existed. */
export async function syncAllSubscriptionOwners(): Promise<number> {
  if (ownersSyncedThisProcess) return 0;
  ownersSyncedThisProcess = true;
  const subscriptions = await prisma.subscription.findMany({ select: { tenantId: true } });
  let fixed = 0;
  for (const { tenantId } of subscriptions) if (await syncSubscriptionOwner(tenantId)) fixed += 1;
  return fixed;
}

type UpdateSubscriptionInput = {
  companyName?: string;
  plan?: string;
  status?: string;
  employeeLimit?: number;
  amount?: number;
  billingCycle?: string;
  renewalAt?: string;
  /** The price agreed with this client for the plan and billing cycle it ends up on (riyals, without tax); 0 removes it, undefined leaves it. */
  customPrice?: number;
};

export async function updateSubscription(tenantId: string, input: UpdateSubscriptionInput, adminName: string) {
  await ensureSchema();
  const existing = await prisma.subscription.findUnique({ where: { tenantId } });
  if (!existing) throw new Error("الاشتراك غير موجود");
  if (input.renewalAt !== undefined && !isValidRenewalAt(input.renewalAt)) throw new Error("تاريخ التجديد غير صالح");
  let companyName = existing.companyName;
  if (input.companyName !== undefined) {
    const { normalizeCompanyName } = await import("./company-name");
    const checked = normalizeCompanyName(input.companyName);
    if ("error" in checked) throw new Error(checked.error);
    companyName = checked.name;
  }

  // Switching the plan name alone leaves employeeLimit/amount stale unless
  // the caller also happens to pass them - look the target plan up so an
  // admin can just pick a plan by name and have its real limit/price follow
  // automatically, the same way a paid checkout would apply them.
  let derivedEmployeeLimit = input.employeeLimit;
  let derivedAmount = input.amount;
  let derivedStatus = input.status;
  let derivedBillingCycle = input.billingCycle;
  let derivedRenewalAt = input.renewalAt;
  if (input.plan !== undefined && input.plan !== existing.plan) {
    const targetPlan = await prisma.plan.findUnique({ where: { name: input.plan } });
    if (!targetPlan) throw new Error("الباقة المطلوبة غير موجودة");
    if (derivedEmployeeLimit === undefined) derivedEmployeeLimit = targetPlan.employeeLimit;
    if (derivedAmount === undefined) derivedAmount = targetPlan.monthlyPrice;
    // Manually assigning a real plan to a tenant still on a trial cycle
    // means the trial is over - graduate it into an active monthly
    // subscription with a fresh renewal date, the same way a paid checkout
    // would, instead of leaving a stale "تجربة" badge next to the new plan.
    if (existing.billingCycle.startsWith("تجربة")) {
      if (derivedStatus === undefined) derivedStatus = "نشط";
      if (derivedBillingCycle === undefined) derivedBillingCycle = "شهري";
      if (derivedRenewalAt === undefined) {
        const renewalDate = new Date();
        renewalDate.setMonth(renewalDate.getMonth() + 1);
        derivedRenewalAt = renewalDate.toISOString().slice(0, 10);
      }
    }
  }

  const finalPlan = input.plan ?? existing.plan;
  const finalCycle = derivedBillingCycle ?? existing.billingCycle;
  if (input.customPrice !== undefined && input.customPrice > 0 && !isBillingCycle(finalCycle)) throw new Error("حدّد دورة فوترة صالحة قبل اعتماد سعر خاص");
  // The agreed price belongs to the plan and cycle it is set on: setting it records both; 0 removes it.
  const customPriceColumns = input.customPrice === undefined ? {} : input.customPrice > 0
    ? { customPrice: Math.round(input.customPrice), customPriceCycle: finalCycle, customPricePlan: finalPlan }
    : { customPrice: 0, customPriceCycle: "", customPricePlan: "" };

  const updated = await prisma.subscription.update({
    where: { tenantId },
    data: {
      companyName,
      plan: finalPlan,
      status: derivedStatus ?? existing.status,
      employeeLimit: derivedEmployeeLimit ?? existing.employeeLimit,
      amount: derivedAmount ?? existing.amount,
      billingCycle: finalCycle,
      renewalAt: derivedRenewalAt ?? existing.renewalAt,
      ...customPriceColumns,
      updatedAt: nowTimestamp()
    }
  });

  invalidateTenantSubscriptionRow(tenantId);
  const changes: string[] = [];
  if (companyName !== existing.companyName) {
    changes.push(`اسم الشركة من "${existing.companyName}" إلى "${companyName}"`);
  }
  if (derivedEmployeeLimit !== undefined && derivedEmployeeLimit !== existing.employeeLimit) {
    changes.push(`حد المستخدمين من ${existing.employeeLimit} إلى ${derivedEmployeeLimit}`);
  }
  if (derivedStatus !== undefined && derivedStatus !== existing.status) {
    changes.push(`حالة الاشتراك من ${existing.status} إلى ${derivedStatus}`);
  }
  if (input.plan !== undefined && input.plan !== existing.plan) {
    changes.push(`الباقة من ${existing.plan} إلى ${input.plan}`);
  }
  if (derivedBillingCycle !== undefined && derivedBillingCycle !== existing.billingCycle) {
    changes.push(`دورة الفوترة من ${existing.billingCycle} إلى ${derivedBillingCycle}`);
  }
  if (input.customPrice !== undefined && input.customPrice > 0 && (input.customPrice !== existing.customPrice || existing.customPriceCycle !== finalCycle || existing.customPricePlan !== finalPlan)) {
    changes.push(`سعر خاص ${Math.round(input.customPrice).toLocaleString("en-US")} ر.س (${finalCycle}) على ${finalPlan}`);
  }
  if (input.customPrice === 0 && existing.customPrice > 0) changes.push("إلغاء السعر الخاص");
  await logAdminAction(
    tenantId,
    existing.companyName,
    changes.length ? `تعديل ${changes.join("، ")} بواسطة ${adminName}.` : `تحديث بيانات الاشتراك بواسطة ${adminName}.`
  );

  return updated;
}

/**
 * Permanently deletes every piece of data belonging to a tenant: their
 * subscription, login accounts, employees, teams, conversations/messages,
 * customers, campaigns, templates, quick replies, automations, bot config,
 * connected-channel settings, work schedules, tags, pending invites,
 * payment history, and activity log. Used for removing test/mistaken
 * accounts - there is no undo.
 */
export async function deleteTenant(tenantId: string) {
  await ensureSchema();
  const subscription = await prisma.subscription.findUnique({ where: { tenantId } });
  if (!subscription) throw new Error("الاشتراك غير موجود");

  const employees = await prisma.employee.findMany({ where: { tenantId }, select: { email: true } });
  const employeeEmails = Array.from(new Set([subscription.ownerEmail, ...employees.map((employee) => employee.email)]));

  await prisma.$transaction([
    // Conversations/customers - children before parents.
    prisma.message.deleteMany({ where: { conversation: { tenantId } } }),
    prisma.conversationTag.deleteMany({ where: { conversation: { tenantId } } }),
    prisma.conversation.deleteMany({ where: { tenantId } }),
    prisma.customer.deleteMany({ where: { tenantId } }),
    // Campaigns.
    prisma.campaignRecipient.deleteMany({ where: { tenantId } }),
    prisma.campaignPayment.deleteMany({ where: { tenantId } }),
    prisma.tenantFeatureGrant.deleteMany({ where: { tenantId } }),
    prisma.campaignBalance.deleteMany({ where: { tenantId } }),
    prisma.campaign.deleteMany({ where: { tenantId } }),
    // Tags, templates, quick replies.
    prisma.tag.deleteMany({ where: { tenantId } }),
    prisma.template.deleteMany({ where: { tenantId } }),
    prisma.quickReply.deleteMany({ where: { tenantId } }),
    // Automations and bot config.
    prisma.automationQueueItem.deleteMany({ where: { tenantId } }),
    prisma.automationRule.deleteMany({ where: { tenantId } }),
    prisma.botNode.deleteMany({ where: { tenantId } }),
    prisma.botSettings.deleteMany({ where: { tenantId } }),
    // Work hours and connected-channel settings.
    prisma.workSchedule.deleteMany({ where: { tenantId } }),
    prisma.integrationSetting.deleteMany({ where: { tenantId } }),
    prisma.emailIntegration.deleteMany({ where: { tenantId } }),
    // Teams - members before the team/employee rows they reference.
    prisma.teamMember.deleteMany({ where: { team: { tenantId } } }),
    prisma.team.deleteMany({ where: { tenantId } }),
    // People and billing history last.
    prisma.subscriptionPayment.deleteMany({ where: { tenantId } }),
    prisma.adminLog.deleteMany({ where: { clientId: tenantId } }),
    prisma.employeeInvite.deleteMany({ where: { email: { in: employeeEmails } } }),
    prisma.employee.deleteMany({ where: { tenantId } }),
    prisma.userAccount.deleteMany({ where: { tenantId } }),
    prisma.subscription.delete({ where: { tenantId } })
  ]);
  // Contacts copied from a phone's WhatsApp Business app are personal data of the workspace.
  const { deleteBusinessAppData } = await import("./whatsapp-coexistence");
  await deleteBusinessAppData(tenantId).catch((error) => console.error("Deleting WhatsApp Business app data failed", error));
  invalidateUserCache();
  invalidateTenantSubscriptionRow(tenantId);

  // Everything else that belongs to the tenant (credentials, knowledge base, catalog, logs...).
  // Each table is cleaned independently and best-effort: the tenant itself is already gone above,
  // and one missing/legacy table must not leave the other tables' data behind. Discount-code
  // usage rows are deliberately kept, they are redemption accounting for the codes.
  const cleanups: Array<[string, () => Promise<unknown>]> = [
    ["supportTicketMessage", async () => {
      const tickets = await prisma.supportTicket.findMany({ where: { tenantId }, select: { id: true } });
      if (tickets.length) await prisma.supportTicketMessage.deleteMany({ where: { ticketId: { in: tickets.map((ticket) => ticket.id) } } });
    }],
    ["supportTicket", () => prisma.supportTicket.deleteMany({ where: { tenantId } })],
    ["apiKey", () => prisma.apiKey.deleteMany({ where: { tenantId } })],
    ["carOrder", async () => (await import("./car-orders")).deleteCarOrdersOfTenant(tenantId)],
    ["webhookDelivery", () => prisma.webhookDelivery.deleteMany({ where: { tenantId } })],
    ["webhookRetry", () => prisma.webhookRetry.deleteMany({ where: { tenantId } })],
    ["webhook", () => prisma.webhook.deleteMany({ where: { tenantId } })],
    ["pushSubscription", () => prisma.pushSubscription.deleteMany({ where: { tenantId } })],
    ["knowledgeBaseEntry", () => prisma.knowledgeBaseEntry.deleteMany({ where: { tenantId } })],
    ["aiWorkspaceSetting", () => prisma.aiWorkspaceSetting.deleteMany({ where: { tenantId } })],
    ["aiUsageBucket", () => prisma.aiUsageBucket.deleteMany({ where: { tenantId } })],
    ["aiUsageEvent", () => prisma.aiUsageEvent.deleteMany({ where: { tenantId } })],
    ["conversationInsight", () => prisma.conversationInsight.deleteMany({ where: { tenantId } })],
    ["conversationSummaryQueueItem", () => prisma.conversationSummaryQueueItem.deleteMany({ where: { tenantId } })],
    ["campaignRecipientClick", () => prisma.campaignRecipientClick.deleteMany({ where: { tenantId } })],
    ["campaignRecurrence", () => prisma.campaignRecurrence.deleteMany({ where: { tenantId } })],
    ["campaignCreditRefund", async () => {
      await (await import("./campaign-refunds")).ensureRefundTable();
      await prisma.$executeRaw`DELETE FROM campaign_credit_refunds WHERE tenant_id = ${tenantId}`;
    }],
    ["segment", () => prisma.segment.deleteMany({ where: { tenantId } })],
    ["lead", () => prisma.lead.deleteMany({ where: { tenantId } })],
    ["linkClick", () => prisma.linkClick.deleteMany({ where: { tenantId } })],
    ["catalogOrder", () => prisma.catalogOrder.deleteMany({ where: { tenantId } })],
    ["product", () => prisma.product.deleteMany({ where: { tenantId } })],
    ["catalogSetting", () => prisma.catalogSetting.deleteMany({ where: { tenantId } })],
    ["branch", () => prisma.branch.deleteMany({ where: { tenantId } })],
    ["featureRequest", () => prisma.featureRequest.deleteMany({ where: { tenantId } })],
    ["tenantPreference", () => prisma.tenantPreference.deleteMany({ where: { tenantId } })],
    ["renewalFollowUp", () => prisma.renewalFollowUp.deleteMany({ where: { tenantId } })],
    ["clientNote", () => prisma.clientNote.deleteMany({ where: { tenantId } })],
    ["adminHiddenClient", () => prisma.adminHiddenClient.deleteMany({ where: { tenantId } })]
  ];
  for (const [name, run] of cleanups) {
    try {
      await run();
    } catch (error) {
      console.error("Tenant cleanup step failed", { tenantId, table: name, error });
    }
  }

  return { companyName: subscription.companyName };
}
