import { notLinkedinCustomer } from "./linkedin-data";
import { Prisma, type Message as MessageRow } from "@prisma/client";
import { RECENT_MESSAGES } from "./conversation-window";
import { dismissedMarker, isStillEscalated, stillAwaitsReply } from "./needs-reply";
import { lastTeamReplyIndex } from "./reply-status";
import { loadCampaignStats } from "./campaign-stats";
import { emailBodyToText } from "./email-text";
import { getXHandles } from "./x-handles";
import { prisma } from "./prisma";
import { messageAttachmentPath } from "./message-attachments";
import { ensureAiSchema } from "./ai-schema";
import { ensureCatalogSchema } from "./catalog-schema";
import { ensureBranchesSchema } from "./branches-schema";
import { ensureClientNotesSchema } from "./client-notes-schema";
import { ensureAdminPermissionsSchema } from "./admin-permissions-schema";
import { ensureAdminHiddenClientsSchema } from "./admin-hidden-clients-schema";
import { ensureFinanceSchema } from "./finance-schema";
import { ensureAdminClientGroupsSchema } from "./admin-client-groups-schema";
import { ensureVisitsSchema } from "./visits-schema";
import { ensureTenantActivitySchema } from "./tenant-activity-schema";
import { ensureEmailUsageSchema } from "./email-usage-schema";
import { ensureWebhookRetriesSchema } from "./webhook-retries-schema";
import { ensureAdminLogsSchema } from "./admin-logs-schema";
import { ensureTenantIntegritySchema } from "./tenant-integrity-schema";
import { ensurePlanPrices } from "./plan-prices";
import { ensureGrantsSchema } from "./grants-schema";
import { ensureFaqSchema } from "./faq-schema";
import { teamLeadNames } from "./team-leads";
import { ensureCustomerLogosSchema } from "./customer-logos-schema";
import { ensureBlogSchema } from "./blog-schema";
import { ensureSolutionSchema } from "./solution-schema";
import { ensureLegalSchema } from "./legal-schema";
import { ensureSeoSchema } from "./seo-schema";
import { planChannelsString } from "./plan-access";
import { UNLIMITED_MESSAGE_QUOTA } from "./message-quota";
import { emailIntegrationId, findTenantEmailIntegration, getOrCreateTenantEmailIntegration } from "./email-integration-lookup";
import { createHash, randomUUID } from "crypto";
import { getPasswordValidationError, hashPassword, verifyPassword } from "./passwords";
import { decryptSecret, encryptSecret, hasIntegrationEncryptionKey, integrationSecretFields } from "./secret-storage";
import { automationRules } from "../app/dashboard/data/automations";
import { textSimilarity, SIMILARITY_CLUSTER_THRESHOLD } from "./text-similarity";
import { templates } from "../app/dashboard/data/templates";
import { cachedFor, SHORT_CACHE_TTL_MS } from "./short-cache";
import type {
  AutomationRule,
  Campaign,
  Conversation,
  Customer,
  Employee,
  IntegrationSettings,
  Message,
  MessageTemplate,
  QuickReply,
  Tag,
  Team,
  WorkSchedule
} from "../app/dashboard/types";

let seedPromise: Promise<void> | null = null;
let schemaPromise: Promise<void> | null = null;
const defaultMetaAppId = process.env.NEXT_PUBLIC_META_APP_ID || process.env.META_APP_ID || "";
const defaultMetaConfigId =
  process.env.NEXT_PUBLIC_META_CONFIG_ID ||
  process.env.META_CONFIG_ID ||
  process.env.WHATSAPP_CONFIGURATION_ID ||
  "";
const defaultGoogleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || "";
const defaultGoogleClientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
export const isPostgresDatabase =
  process.env.DATABASE_URL?.startsWith("postgres://") || process.env.DATABASE_URL?.startsWith("postgresql://");
const defaultLoginEmail = "test@audiencew.sa";
const developmentDemoPassword = process.env.DEMO_LOGIN_PASSWORD?.trim() || "";
const demoUserAccounts = developmentDemoPassword ? [
  {
    id: "user-owner",
    employeeId: "emp-owner",
    name: "عبدالعزيز الكيالي",
    email: defaultLoginEmail,
    password: developmentDemoPassword,
    role: "مالك الحساب",
    tenantId: "tenant-demo"
  },
  {
    id: "user-support",
    employeeId: "emp-noura",
    name: "نورة القحطاني",
    email: "noura@audiencew.sa",
    password: developmentDemoPassword,
    role: "مالك الحساب",
    tenantId: "tenant-noura"
  }
] : [];

export type UserAccount = {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: string;
  tenantId: string;
  profileLogo: string;
  isPlatformAdmin: number;
  sessionVersion: number;
  disabled: number;
  lastLoginAt: string;
  lastLoginIp: string;
  failedLoginAttempts: number;
  lockedAt: string;
  twoFactorEnabled: number;
  createdAt: string;
};

function parseEmailList(value?: string) {
  return Array.from(new Set(
    (value || "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  ));
}

// Platform-admin access is a persisted database permission. Environment values
// are only a bootstrap/provisioning aid and must never silently upgrade an
// arbitrary tenant account just because its email matches a string.
const configuredSuperAdminEmail = (process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
const configuredSuperAdminName = (process.env.SUPER_ADMIN_NAME || "Abdulaziz").trim() || "Super Admin";
const configuredSuperAdminPasswordCandidate = process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD?.trim() || "";
const configuredSuperAdminPasswordError = configuredSuperAdminPasswordCandidate && !configuredSuperAdminEmail
  ? "SUPER_ADMIN_EMAIL is required when SUPER_ADMIN_BOOTSTRAP_PASSWORD is set"
  : configuredSuperAdminPasswordCandidate
    ? getPasswordValidationError(configuredSuperAdminPasswordCandidate)
    : null;
const configuredSuperAdminPassword = configuredSuperAdminPasswordError
  ? ""
  : configuredSuperAdminPasswordCandidate;
if (configuredSuperAdminPasswordError) {
  // Bootstrap is optional. A stale hosting variable must not take down login,
  // dashboards, or unrelated API routes; disable only the unsafe bootstrap.
  console.error(`Super-admin bootstrap disabled: ${configuredSuperAdminPasswordError}`);
}
const platformAdminEmails = Array.from(new Set([
  ...parseEmailList(process.env.PLATFORM_ADMIN_EMAILS),
  ...(configuredSuperAdminEmail ? [configuredSuperAdminEmail] : [])
]));

export type ProviderClient = {
  id: string;
  company: string;
  owner: string;
  plan: string;
  status: "نشط" | "تجربة" | "بانتظار الربط";
  subscriptionStatus: "مدفوع" | "تجريبي" | "قيد التجهيز";
  renewal: string;
  phone: string;
  wabaId: string;
  conversations: number;
  employees: number;
  lastActivity: string;
  createdAt: string;
};

export type ProviderSubscription = {
  id: string;
  clientId: string;
  clientName: string;
  plan: string;
  status: "مدفوع" | "تجريبي" | "قيد التجهيز";
  amount: number;
  renewal: string;
  billingCycle: string;
  paymentMethod: string;
};

export type AdminLog = {
  id: string;
  at: string;
  clientId: string;
  clientName: string;
  source: string;
  level: "معلومة" | "تنبيه" | "خطأ";
  message: string;
};

export { hashPassword } from "./passwords";

function shouldEncryptIntegrationSecrets() {
  return process.env.NODE_ENV !== "production" || hasIntegrationEncryptionKey();
}

function maybeEncryptGeneratedSecret(value: string) {
  return shouldEncryptIntegrationSecrets() ? encryptSecret(value) : value;
}

function readStoredSecret(value?: string | null) {
  if (value?.startsWith("enc:v1:") && !hasIntegrationEncryptionKey()) return "";
  try {
    return decryptSecret(value);
  } catch (error) {
    // AES-GCM throws "Unsupported state or unable to authenticate data" when
    // the configured key doesn't match the one the value was encrypted
    // under (e.g. ENCRYPTION_KEY rotated or regenerated since). That's
    // unrecoverable for this stored value specifically - the account needs
    // to reconnect - but it must not take down every other field/channel on
    // the same request the way an uncaught throw here did.
    console.error("readStoredSecret: failed to decrypt a stored integration secret", error);
    return "";
  }
}

// Columns added by the payment-ledger migration, declared once so the
// PostgreSQL compatibility bridge, the legacy PostgreSQL repair path and
// the SQLite bootstrap can never drift from each other (or from
// prisma/schema.prisma). Each is TEXT NOT NULL DEFAULT ''.
const paymentLedgerColumns: Record<"subscription_payments" | "campaign_payments", string[]> = {
  subscription_payments: [
    "gateway",
    "gateway_payment_id",
    "payment_method",
    "gateway_status",
    "failure_reason",
    "failed_at",
    "initiated_by",
    "metadata_json",
    "period_start",
    "period_end",
    "promo_code"
  ],
  campaign_payments: [
    "gateway",
    "gateway_payment_id",
    "payment_method",
    "gateway_status",
    "failure_reason",
    "failed_at",
    "initiated_by",
    "metadata_json"
  ]
};

// Checks information_schema first and only ALTERs what is actually missing:
// even `ADD COLUMN IF NOT EXISTS` takes an ACCESS EXCLUSIVE lock, and this
// runs on every new instance - an unconditional ALTER could queue behind any
// open transaction and stall the billing pages that read these tables.
async function ensurePostgresPaymentLedgerColumns() {
  const tables = Object.keys(paymentLedgerColumns);
  const rows = await prisma.$queryRawUnsafe<Array<{ table_name: string; column_name: string }>>(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name IN (${tables.map((_, i) => `$${i + 1}`).join(", ")})`,
    ...tables
  );
  const present = new Set(rows.map((row) => `${row.table_name}.${row.column_name}`));
  const presentTables = new Set(rows.map((row) => row.table_name));
  const alters: string[] = [];
  for (const [table, columns] of Object.entries(paymentLedgerColumns)) {
    // A table that doesn't exist yet is created elsewhere with these columns.
    if (!presentTables.has(table)) continue;
    const missing = columns.filter((column) => !present.has(`${table}.${column}`));
    if (!missing.length) continue;
    alters.push(`ALTER TABLE ${table} ${missing.map((column) => `ADD COLUMN IF NOT EXISTS ${column} TEXT NOT NULL DEFAULT ''`).join(", ")}`);
  }
  if (!alters.length) return;
  // Both tables in ONE transaction, so a reader never sees a half-applied
  // state (one payment table with the new columns and the other without).
  // One transaction = one pooled connection, so SET LOCAL applies to every ALTER.
  await prisma.$transaction([
    prisma.$executeRawUnsafe(`SET LOCAL lock_timeout = '10s'`),
    ...alters.map((statement) => prisma.$executeRawUnsafe(statement))
  ]);
}

// SQLite has no ADD COLUMN IF NOT EXISTS, so consult PRAGMA table_info first.
async function ensureSqlitePaymentLedgerColumns() {
  for (const [table, columns] of Object.entries(paymentLedgerColumns)) {
    const existing = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(${table})`);
    for (const column of columns) {
      if (!existing.some((entry) => entry.name === column)) {
        await prisma.$executeRawUnsafe(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
      }
    }
  }
}

/**
 * One-time, idempotent introduction of the 2026 pricing tiers (by
 * organization size) alongside per-plan channel restrictions. Deliberately
 * additive, never a rename: the 3 original plans (باقة البداية/النمو/الأعمال)
 * are only deactivated, not touched otherwise, so every existing
 * subscriber's Subscription.plan string keeps resolving to a real, unchanged
 * Plan row with its original price/limit/unrestricted channel access
 * (allowedChannels defaults to "*"). Only brand-new signups/upgrades see the
 * 5 new tiers. Guarded by checking for "باقة الأفراد" so this runs at most
 * once per database regardless of how many times ensureSchema() replays it.
 */
/** Best-effort placeholder for a legacy column we don't recognize, by its Postgres data type. */
function placeholderForColumnType(dataType: string): unknown {
  const type = dataType.toLowerCase();
  if (type.includes("timestamp") || type === "date") return new Date().toISOString();
  if (type.includes("bool")) return false;
  if (type.includes("json")) return "{}";
  if (type === "array") return [];
  if (/int|numeric|double|real|decimal|serial/.test(type)) return 0;
  return "";
}

/**
 * Inserts a row into the live `plans` table without needing to know its
 * full column list in advance. Production's real table carries legacy
 * columns (monthly_amount, and others still unidentified - see the
 * 2026-09-21 incident) that predate this codebase's Prisma schema and were
 * never migrated here, each a landmine for a plain prisma.plan.create()/
 * upsert(). This introspects the actual columns at insert time: known
 * fields get their real value, and any OTHER column that's NOT NULL with
 * no default gets a type-appropriate placeholder instead of blocking the
 * whole insert - self-healing against drift we don't know about yet,
 * rather than hardcoding one more column name every time we get paged.
 */
export async function insertPlanRowSelfHealing(known: Record<string, unknown>) {
  const columns = await prisma.$queryRawUnsafe<Array<{ column_name: string; is_nullable: string; column_default: string | null; data_type: string }>>(
    `SELECT column_name, is_nullable, column_default, data_type FROM information_schema.columns WHERE table_name = 'plans'`
  );
  const insertColumns: string[] = [];
  const insertValues: unknown[] = [];
  for (const column of columns) {
    if (column.column_name in known) {
      insertColumns.push(column.column_name);
      insertValues.push(known[column.column_name]);
    } else if (column.is_nullable === "NO" && column.column_default === null) {
      insertColumns.push(column.column_name);
      insertValues.push(placeholderForColumnType(column.data_type));
    }
  }
  const placeholders = insertColumns.map((_, i) => `$${i + 1}`);
  await prisma.$executeRawUnsafe(
    `INSERT INTO plans (${insertColumns.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders.join(", ")}) ON CONFLICT (id) DO NOTHING`,
    ...insertValues
  );
}

async function applyPricingTierRestructure() {
  // Never allowed to take ensureSchema() - and with it every route in the
  // app, including login - down with it. Production's live `plans` table
  // carries a `monthly_amount` NOT NULL column that predates this codebase's
  // Prisma schema entirely (no migration here ever created it - external
  // drift), which broke the raw prisma.plan.upsert() below and, because
  // ensureSchema() rethrows and is retried on every single request, took the
  // entire site down until this was caught (2026-09-21 incident). The
  // targeted INSERT below works around that specific column; this catch is
  // the backstop against the next piece of drift we don't know about yet.
  try {
    const alreadyApplied = await prisma.plan.findUnique({ where: { name: "باقة الأفراد" } });
    if (alreadyApplied) return;

    const now = new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
      dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh", numberingSystem: "latn", calendar: "gregory"
    }).format(new Date());

    const newPlans = [
      // AI Copilot (Linkly-managed) starts at the small-enterprises tier and
      // up - aiDailyLimit/aiMonthlyLimit 0 means "not included" (see the Plan
      // model comment); individuals/regular tenants can still bring their own
      // API key regardless, per the same comment. messageQuota is marketing
      // campaign messages credited per billing period (see
      // applyConfirmedSubscriptionPayment in lib/subscriptions.ts);
      // UNLIMITED_MESSAGE_QUOTA (-1) on the enterprise tier.
      { id: "plan-individuals", name: "باقة الأفراد", monthlyPrice: 199, employeeLimit: 1, sortOrder: 1, allowedChannels: planChannelsString("باقة الأفراد"), aiDailyLimit: 0, aiMonthlyLimit: 0, messageQuota: 500 },
      { id: "plan-regular", name: "الباقة العادية", monthlyPrice: 349, employeeLimit: 3, sortOrder: 2, allowedChannels: planChannelsString("الباقة العادية"), aiDailyLimit: 0, aiMonthlyLimit: 0, messageQuota: 1500 },
      { id: "plan-small-org", name: "باقة المؤسسات الصغيرة", monthlyPrice: 599, employeeLimit: 6, sortOrder: 3, allowedChannels: planChannelsString("باقة المؤسسات الصغيرة"), aiDailyLimit: 50, aiMonthlyLimit: 1000, messageQuota: 3000 },
      { id: "plan-large-org", name: "باقة المؤسسات الكبيرة", monthlyPrice: 899, employeeLimit: 8, sortOrder: 4, allowedChannels: planChannelsString("باقة المؤسسات الكبيرة"), aiDailyLimit: 100, aiMonthlyLimit: 2000, messageQuota: 5000 },
      { id: "plan-enterprise", name: "باقة الشركات", monthlyPrice: 1599, employeeLimit: 100, sortOrder: 5, allowedChannels: planChannelsString("باقة الشركات"), aiDailyLimit: 300, aiMonthlyLimit: 6000, messageQuota: UNLIMITED_MESSAGE_QUOTA }
    ];
    for (const plan of newPlans) {
      if (isPostgresDatabase) {
        await insertPlanRowSelfHealing({
          id: plan.id,
          name: plan.name,
          monthly_price: plan.monthlyPrice,
          monthly_amount: plan.monthlyPrice,
          employee_limit: plan.employeeLimit,
          sort_order: plan.sortOrder,
          active: 1,
          ai_daily_limit: plan.aiDailyLimit,
          ai_monthly_limit: plan.aiMonthlyLimit,
          allowed_channels: plan.allowedChannels,
          message_quota: plan.messageQuota,
          created_at: now,
          updated_at: now
        });
      } else {
        await prisma.plan.upsert({
          where: { id: plan.id },
          update: {},
          create: { ...plan, active: 1, createdAt: now, updatedAt: now }
        });
      }
    }

    // Hidden from new signups/admin "add client" going forward; every existing
    // subscriber on one of these keeps working exactly as before.
    await prisma.plan.updateMany({
      where: { name: { in: ["باقة البداية", "باقة النمو", "باقة الأعمال"] } },
      data: { active: 0 }
    });
  } catch (error) {
    console.error("[applyPricingTierRestructure] failed - will retry on the next request, but must not block it", error);
  }
}

async function runRequiredProductionMigrations() {
  if (!isPostgresDatabase) return;

  // Prisma selects every model field, so deploying a newly generated client
  // before these additive columns exist makes even read-only admin pages fail.
  // Keep this small compatibility bridge active in production even when the
  // broad legacy runtime schema repair is disabled. The statements are
  // idempotent and can be removed once every environment runs migrate deploy.
  await prisma.$executeRawUnsafe(
    `ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS disabled INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE employees ADD COLUMN IF NOT EXISTS user_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE teams ADD COLUMN IF NOT EXISTS co_leads TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS employees_user_id_idx ON employees (user_id)`
  );
  await prisma.$executeRawUnsafe(
    `UPDATE employees SET user_id = user_accounts.id
     FROM user_accounts
     WHERE employees.user_id = '' AND lower(user_accounts.email) = lower(employees.email)`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE employee_invites ADD COLUMN IF NOT EXISTS invite_tenant_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE employee_invites ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE employee_invites ADD COLUMN IF NOT EXISTS permissions TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE campaign_payments ADD COLUMN IF NOT EXISTS amount_halalas INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS amount_halalas INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`
  );
  await prisma.$executeRawUnsafe(
    `UPDATE integration_settings SET tenant_id = split_part(id, ':', 1) WHERE position(':' in id) > 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE email_integrations ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`
  );
  await prisma.$executeRawUnsafe(
    `UPDATE email_integrations SET tenant_id = substring(id from 7) WHERE id LIKE 'email:%' AND length(id) > 6`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS integration_settings_tenant_id_idx ON integration_settings(tenant_id)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS integration_settings_tenant_id_provider_idx ON integration_settings(tenant_id, provider)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS email_integrations_tenant_id_idx ON email_integrations(tenant_id)`
  );
  await prisma.$executeRawUnsafe(
    `UPDATE campaign_payments SET amount_halalas = CAST(ROUND(amount * 100) AS INTEGER) WHERE amount_halalas = 0 AND amount IS NOT NULL`
  );
  await prisma.$executeRawUnsafe(
    `UPDATE subscription_payments SET amount_halalas = CAST(ROUND(amount * 100) AS INTEGER) WHERE amount_halalas = 0 AND amount IS NOT NULL`
  );
  // Payment ledger details (migration 20260917090000_payment_ledger_details).
  // Same additive bridge as above: the generated Prisma client selects these
  // columns on every payment read, so they must exist the moment a build
  // that knows about them starts serving - before `migrate deploy` has run.
  await ensurePostgresPaymentLedgerColumns();
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS rating INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS rating_employee TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS rating_requested_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS rating_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS escalated_for_message_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS x_mentions_rate_limited_until TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS x_dm_rate_limited_until TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS x_dm_synced_until_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS x_mentions_synced_until_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS youtube_channel_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS youtube_channel_title TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS youtube_refresh_token TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS youtube_token_expires_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS youtube_comments_synced_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS linkedin_org_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS linkedin_org_name TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS linkedin_refresh_token TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS linkedin_token_expires_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE customers ADD COLUMN IF NOT EXISTS reengagement_sent_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE customers ADD COLUMN IF NOT EXISTS last_visit_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE customers ADD COLUMN IF NOT EXISTS visit_count INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS reengagement_enabled INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS reengagement_days INTEGER NOT NULL DEFAULT 30`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS reengagement_template_name TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS linkedin_comments_synced_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS lead_ads_enabled INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS lead_welcome_template_name TEXT NOT NULL DEFAULT ''`
  );
  // These three were only ever added inside the broad legacy schema-repair
  // block below, which is gated off in production - the same class of bug
  // as the user_accounts.disabled outage above. Prisma selects every
  // TenantPreference/Conversation field on any plain query, so a live
  // production DB missing them takes down every request that touches
  // branding or the conversations list, not just the feature that added them.
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS brand_name TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS brand_logo_data_url TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS brand_color TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS closed_at TEXT NOT NULL DEFAULT ''`
  );
  // Sales Kanban (pipeline stage/deal value) + marketing-click attribution -
  // added directly here, not the disabled legacy block, per the closed_at
  // lesson immediately above.
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS pipeline_stage TEXT NOT NULL DEFAULT 'جديد'`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS deal_value DOUBLE PRECISION NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS attr_page_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS attr_link_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS attr_button_id TEXT NOT NULL DEFAULT ''`
  );
  for (const column of [
    "attr_page_id", "attr_link_id", "attr_button_id", "attr_referrer",
    "attr_utm_source", "attr_utm_medium", "attr_utm_campaign", "attr_utm_content"
  ]) {
    await prisma.$executeRawUnsafe(`ALTER TABLE customers ADD COLUMN IF NOT EXISTS ${column} TEXT NOT NULL DEFAULT ''`);
  }
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS attr_referrer TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS attr_utm_source TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS attr_utm_medium TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS attr_utm_campaign TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE conversations ADD COLUMN IF NOT EXISTS attr_utm_content TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS link_clicks (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    page_id TEXT NOT NULL,
    link_id TEXT NOT NULL,
    button_id TEXT NOT NULL DEFAULT '',
    referrer TEXT NOT NULL DEFAULT '',
    utm_source TEXT NOT NULL DEFAULT '',
    utm_medium TEXT NOT NULL DEFAULT '',
    utm_campaign TEXT NOT NULL DEFAULT '',
    utm_content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    matched_conversation_id TEXT NOT NULL DEFAULT ''
  )`);
  await prisma.$executeRawUnsafe(`ALTER TABLE link_clicks ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  await prisma.$executeRawUnsafe(`ALTER TABLE link_clicks ADD COLUMN IF NOT EXISTS button_id TEXT NOT NULL DEFAULT ''`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS link_clicks_tenant_id_created_at_idx ON link_clicks (tenant_id, created_at)`
  );
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS admin_action_logs (
    id TEXT PRIMARY KEY,
    admin_user_id TEXT NOT NULL,
    admin_email TEXT NOT NULL,
    admin_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS admin_action_logs_admin_user_id_created_at_idx ON admin_action_logs (admin_user_id, created_at)`
  );
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS renewal_followups (
    tenant_id TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'new',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`);
  // Developer API/webhooks tables (feat: f2b8f2b) never reached this
  // production bridge - the runtime-repair section further down that
  // otherwise creates them is skipped entirely in production, so
  // /api/developer/keys and /api/developer/webhooks 500ed with
  // "table does not exist" on every real request.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    key_hash TEXT NOT NULL UNIQUE,
    key_prefix TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL DEFAULT ''
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS api_keys_tenant_id_idx ON api_keys (tenant_id)`
  );
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS webhooks (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    url TEXT NOT NULL,
    secret TEXT NOT NULL,
    events TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS webhooks_tenant_id_idx ON webhooks (tenant_id)`
  );
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id TEXT PRIMARY KEY,
    webhook_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    event TEXT NOT NULL,
    http_status INTEGER NOT NULL DEFAULT 0,
    success INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS webhook_deliveries_webhook_id_created_at_idx ON webhook_deliveries (webhook_id, created_at)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS webhook_deliveries_tenant_id_idx ON webhook_deliveries (tenant_id)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS admin_action_logs_target_type_target_id_idx ON admin_action_logs (target_type, target_id)`
  );

  // Legacy column from before this table's tenant scoping was renamed
  // workspace_id -> tenant_id (same class of leftover as the subscriptions
  // table cleanup above). Nothing in the current schema reads or writes
  // workspace_id, but its own unique index on (workspace_id, name) is still
  // enforced - since every row shares the same (empty/default) value there,
  // any template name that already exists for one tenant (e.g. Meta's
  // default "hello_world") fails to save for every other tenant with a
  // P2002 unique-constraint error. Dropping the column drops its dependent
  // indexes with it.
  await prisma.$executeRawUnsafe(
    `ALTER TABLE templates DROP COLUMN IF EXISTS workspace_id`
  );

  // Campaign link-click tracking - added directly here, not the disabled
  // legacy block, per the closed_at lesson above.
  await prisma.$executeRawUnsafe(
    `ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS link_tracking_enabled INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS destination_url TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS tracking_code TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS read_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS clicked_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS delivery_failed INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS delivery_error TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS click_count INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''`);
  await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS tags TEXT NOT NULL DEFAULT ''`);
  await prisma.$executeRawUnsafe(`ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS delivered_at TEXT NOT NULL DEFAULT ''`);
  await prisma.$executeRawUnsafe(`ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS replied_at TEXT NOT NULL DEFAULT ''`);
  await prisma.$executeRawUnsafe(`ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS claimed_at TEXT NOT NULL DEFAULT ''`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_balance_entries (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    campaign_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'usage',
    messages INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS campaign_balance_entries_tenant_id_created_at_idx ON campaign_balance_entries(tenant_id, created_at)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS campaign_balance_entries_campaign_id_idx ON campaign_balance_entries(campaign_id)`);
  await backfillCampaignBalanceEntries();
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS campaign_recipients_tracking_code_idx ON campaign_recipients(tracking_code)`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE plans ADD COLUMN IF NOT EXISTS ai_daily_limit INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE plans ADD COLUMN IF NOT EXISTS ai_monthly_limit INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE plans ADD COLUMN IF NOT EXISTS allowed_channels TEXT NOT NULL DEFAULT '*'`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE plans ADD COLUMN IF NOT EXISTS message_quota INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE plans ADD COLUMN IF NOT EXISTS feature_items_ar TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE plans ADD COLUMN IF NOT EXISTS feature_items_en TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE plans ADD COLUMN IF NOT EXISTS email_quota INTEGER NOT NULL DEFAULT -1`
  );
  await applyPricingTierRestructure();

  // Segment targeting by a past campaign's engagement bucket - added
  // directly here, not the disabled legacy block, per the closed_at lesson
  // above.
  await prisma.$executeRawUnsafe(
    `ALTER TABLE segments ADD COLUMN IF NOT EXISTS source_campaign_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE segments ADD COLUMN IF NOT EXISTS engagement_bucket TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE segments ADD COLUMN IF NOT EXISTS engagement_date_from TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE segments ADD COLUMN IF NOT EXISTS engagement_date_to TEXT NOT NULL DEFAULT ''`
  );
  // Segment targeting by an exact click count (migration
  // 20260921090000_segment_engagement_click_count).
  await prisma.$executeRawUnsafe(
    `ALTER TABLE segments ADD COLUMN IF NOT EXISTS engagement_click_count INTEGER NOT NULL DEFAULT 0`
  );

  // Workspace AI settings/usage tables - added directly here, not the
  // disabled legacy block, per the closed_at lesson above.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ai_workspace_settings (
    tenant_id TEXT PRIMARY KEY,
    provider TEXT NOT NULL DEFAULT 'gemini',
    model TEXT NOT NULL DEFAULT '',
    api_key TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 0,
    prompt TEXT NOT NULL DEFAULT '',
    daily_limit INTEGER NOT NULL DEFAULT 100,
    monthly_limit INTEGER NOT NULL DEFAULT 1000,
    input_rate DOUBLE PRECISION,
    output_rate DOUBLE PRECISION,
    updated_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ai_usage_buckets (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    period TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS ai_usage_buckets_tenant_id_period_idx ON ai_usage_buckets(tenant_id, period)`
  );
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ai_usage_events (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    operation TEXT NOT NULL,
    status TEXT NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    estimated_cost DOUBLE PRECISION,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS ai_usage_events_tenant_id_created_at_idx ON ai_usage_events(tenant_id, created_at)`
  );

  // Snapchat channel + the Leads table it feeds - added directly here, not
  // the disabled legacy block, per the closed_at lesson above.
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS snapchat_ad_account_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS snapchat_organization_id TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS snapchat_org_name TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS snapchat_refresh_token TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS snapchat_token_expires_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS snapchat_leads_synced_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS whatsapp_payment_issue_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL,
    source_id TEXT NOT NULL DEFAULT '',
    form_id TEXT NOT NULL DEFAULT '',
    form_name TEXT NOT NULL DEFAULT '',
    campaign_id TEXT NOT NULL DEFAULT '',
    ad_account_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    answers_json TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS leads_tenant_id_idx ON leads(tenant_id)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS leads_tenant_id_source_idx ON leads(tenant_id, source)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS leads_tenant_id_created_at_idx ON leads(tenant_id, created_at)`
  );
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_key ON push_subscriptions(endpoint)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS push_subscriptions_tenant_id_idx ON push_subscriptions(tenant_id)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx ON push_subscriptions(user_id)`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE customers ADD COLUMN IF NOT EXISTS marketing_opt_out INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE customers ADD COLUMN IF NOT EXISTS marketing_opt_out_at TEXT NOT NULL DEFAULT ''`
  );
  // Per-click log (migration 20260920120000_campaign_recipient_click_log) -
  // same bridge reasoning as leads/push_subscriptions above.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_recipient_clicks (
    id TEXT PRIMARY KEY,
    recipient_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    clicked_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS campaign_recipient_clicks_recipient_id_idx ON campaign_recipient_clicks(recipient_id)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS campaign_recipient_clicks_tenant_id_idx ON campaign_recipient_clicks(tenant_id)`
  );
  // subscription_payments.list_price, .proration_credit_amount,
  // .billing_cycle and .plan_message_quota were all wrongly added further
  // down in runSchemaMigrations()'s general body, which is SKIPPED in
  // production unless ENABLE_RUNTIME_SCHEMA_REPAIR=true (it isn't set) - so
  // none of these columns ever actually reached production, breaking every
  // prisma.subscriptionPayment query (dashboard, /api/templates,
  // /api/cron/campaigns) with "column does not exist" (2026-09-21
  // incident #2). Belongs here, in the bridge that always runs.
  await prisma.$executeRawUnsafe(
    `ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS list_price DOUBLE PRECISION NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS proration_credit_amount DOUBLE PRECISION NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS billing_cycle TEXT NOT NULL DEFAULT 'شهري'`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS plan_message_quota INTEGER NOT NULL DEFAULT 0`
  );
  // templates.header_media_data_url and .media_token (migration
  // 20260921090000_template_media_token) have the exact same misplacement
  // bug - added past this function's boundary, in the section skipped in
  // production. Broke /api/templates and /api/templates/sync-meta with
  // "column does not exist" (surfaced as "Meta connection timed out" in
  // the UI, since the WhatsApp Templates page's fetch failure has no more
  // specific error message).
  await prisma.$executeRawUnsafe(
    `ALTER TABLE templates ADD COLUMN IF NOT EXISTS header_media_data_url TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE templates ADD COLUMN IF NOT EXISTS media_token TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS templates_media_token_idx ON templates(media_token)`
  );
  // Off-hours auto-reply toggle (lib/work-hours.ts checkOffHoursAutoReply) -
  // replaces the old magic-name AutomationRule lookup, which had no UI path
  // to create the row it depended on and so was permanently unreachable.
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS off_hours_auto_reply_enabled INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS off_hours_auto_reply_message TEXT NOT NULL DEFAULT ''`
  );
  // Voice-note transcription (lib/workspace-ai.ts runWorkspaceTranscription).
  await prisma.$executeRawUnsafe(
    `ALTER TABLE messages ADD COLUMN IF NOT EXISTS transcript TEXT NOT NULL DEFAULT ''`
  );
  // Failed-login lockout + optional email 2FA (app/api/auth/login/route.ts,
  // lib/two-factor.ts).
  await prisma.$executeRawUnsafe(
    `ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS locked_at TEXT NOT NULL DEFAULT ''`
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS two_factor_enabled INTEGER NOT NULL DEFAULT 0`
  );
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS two_factor_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS two_factor_codes_user_id_idx ON two_factor_codes(user_id)`
  );
  // Configurable escalation threshold (lib/response-sla.ts).
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS escalation_minutes INTEGER NOT NULL DEFAULT 30`
  );
  // Owner switch for the same escalation (on unless switched off).
  await prisma.$executeRawUnsafe(
    `ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS escalation_enabled INTEGER NOT NULL DEFAULT 1`
  );
  // A price agreed with one client for one plan and cycle (Prisma reads these with every subscription).
  await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS custom_price INTEGER NOT NULL DEFAULT 0`);
  await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS custom_price_cycle TEXT NOT NULL DEFAULT ''`);
  await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS custom_price_plan TEXT NOT NULL DEFAULT ''`);
  // Structured data an admin added to a blog post (Prisma reads it with every post; the table may not exist yet on a new database).
  await prisma.$executeRawUnsafe(`DO $$ BEGIN IF to_regclass('blog_posts') IS NOT NULL THEN ALTER TABLE blog_posts ADD COLUMN IF NOT EXISTS json_ld TEXT NOT NULL DEFAULT ''; END IF; END $$`);
}

async function runSchemaMigrations() {
  await runRequiredProductionMigrations();

  if (process.env.NODE_ENV === "production" && process.env.ENABLE_RUNTIME_SCHEMA_REPAIR !== "true") {
    return;
  }

  if (isPostgresDatabase) {
    await prisma.$executeRawUnsafe(`ALTER TABLE customers ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE tags ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE tags DROP CONSTRAINT IF EXISTS tags_name_key`);
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'whatsapp'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS last_activity_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS closed_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS created_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS author TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_type TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_url TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_name TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_mime TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS meta_media_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS source_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS source_url TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS source_label TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_message_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_text TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_author TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivery_status TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivery_error TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS x_consumer_key TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS x_consumer_secret TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS x_bearer_token TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS x_access_token TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS x_access_token_secret TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS google_account_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS google_location_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS google_refresh_token TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`UPDATE integration_settings SET tenant_id = split_part(id, ':', 1) WHERE position(':' in id) > 0`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS email_integrations (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
      provider TEXT NOT NULL,
      status TEXT NOT NULL,
      sender_name TEXT NOT NULL DEFAULT '',
      email_address TEXT NOT NULL DEFAULT '',
      webhook_secret TEXT NOT NULL DEFAULT '',
      access_token TEXT NOT NULL DEFAULT '',
      refresh_token TEXT NOT NULL DEFAULT '',
      token_expires_at TEXT NOT NULL DEFAULT '',
      last_synced_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE email_integrations ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`UPDATE email_integrations SET tenant_id = substring(id from 7) WHERE id LIKE 'email:%' AND length(id) > 6`);
    await prisma.$executeRawUnsafe(`ALTER TABLE email_integrations ADD COLUMN IF NOT EXISTS last_synced_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS bot_ran_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS bot_waiting_node_title TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS bot_settings (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL UNIQUE,
      channel TEXT NOT NULL DEFAULT 'whatsapp',
      enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE bot_settings DROP CONSTRAINT IF EXISTS bot_settings_tenant_id_key`);
    await prisma.$executeRawUnsafe(`ALTER TABLE bot_settings ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'whatsapp'`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS bot_nodes (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'whatsapp',
      position INTEGER NOT NULL DEFAULT 0,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`);
    // Must run after the CREATE TABLE above - ALTER TABLE on a table that
    // doesn't exist yet throws in Postgres even with IF NOT EXISTS on the
    // column (that guard only covers the column, not the table), which
    // previously aborted every single ensureSchema() call downstream.
    await prisma.$executeRawUnsafe(`ALTER TABLE bot_nodes ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'whatsapp'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE bot_nodes ADD COLUMN IF NOT EXISTS canvas_x DOUBLE PRECISION NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE bot_nodes ADD COLUMN IF NOT EXISTS canvas_y DOUBLE PRECISION NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS knowledge_base_entries (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      question TEXT NOT NULL DEFAULT '',
      answer TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS automation_queue (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
      run_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sent INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0,
      progress TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'whatsapp'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS template_name TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'ar'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS scheduled_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS header_media_data_url TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS recurrence_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_recurrences (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      template_name TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'ar',
      header_media_data_url TEXT NOT NULL DEFAULT '',
      recipients_json TEXT NOT NULL,
      interval_days INTEGER NOT NULL,
      next_run_at TEXT NOT NULL,
      end_at TEXT NOT NULL DEFAULT '',
      occurrences INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'نشطة',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS segments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      tag_names TEXT NOT NULL DEFAULT '',
      inactive_days INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS conversation_insights (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL UNIQUE,
      tenant_id TEXT NOT NULL,
      intent TEXT NOT NULL DEFAULT '',
      satisfaction_level TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS conversation_summary_queue (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      key_hash TEXT NOT NULL UNIQUE,
      key_prefix TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT NOT NULL DEFAULT ''
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      url TEXT NOT NULL,
      secret TEXT NOT NULL,
      events TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id TEXT PRIMARY KEY,
      webhook_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      event TEXT NOT NULL,
      http_status INTEGER NOT NULL DEFAULT 0,
      success INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_recipients (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
      phone TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'قيد الإرسال',
      error TEXT NOT NULL DEFAULT '',
      message_id TEXT NOT NULL DEFAULT '',
      sent_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_balances (
      tenant_id TEXT PRIMARY KEY,
      balance INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaign_balances ADD COLUMN IF NOT EXISTS last_top_up_amount INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaign_balances ADD COLUMN IF NOT EXISTS purchased_balance INTEGER NOT NULL DEFAULT -1`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS tenant_preferences (
      tenant_id TEXT PRIMARY KEY,
      leads_pipeline_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS brand_name TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS brand_logo_data_url TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE tenant_preferences ADD COLUMN IF NOT EXISTS brand_color TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_payments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      messages INTEGER NOT NULL,
      amount DOUBLE PRECISION NOT NULL,
      amount_halalas INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'قيد الانتظار',
      moyasar_id TEXT NOT NULL DEFAULT '',
      payment_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      completed_at TEXT NOT NULL DEFAULT ''
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE campaign_payments ADD COLUMN IF NOT EXISTS amount_halalas INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE templates ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE templates ADD COLUMN IF NOT EXISTS id TEXT`);
    await prisma.$executeRawUnsafe(`UPDATE templates SET id = 'tmpl-' || tenant_id || '-' || name WHERE id IS NULL`);
    try {
      await prisma.$executeRawUnsafe(`ALTER TABLE templates ALTER COLUMN id SET NOT NULL`);
      await prisma.$executeRawUnsafe(`ALTER TABLE templates DROP CONSTRAINT IF EXISTS templates_pkey`);
      await prisma.$executeRawUnsafe(`ALTER TABLE templates ADD CONSTRAINT templates_pkey PRIMARY KEY (id)`);
      await prisma.$executeRawUnsafe(`ALTER TABLE templates DROP CONSTRAINT IF EXISTS templates_name_tenant_id_key`);
      await prisma.$executeRawUnsafe(`ALTER TABLE templates ADD CONSTRAINT templates_name_tenant_id_key UNIQUE (name, tenant_id)`);
    } catch (error) {
      console.error("Template table primary key migration failed", error);
    }
    await prisma.$executeRawUnsafe(`ALTER TABLE quick_replies ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE work_schedules ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS off_hours_notified_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS escalated_for_message_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE teams ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE teams ADD COLUMN IF NOT EXISTS co_leads TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS is_platform_admin INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS profile_logo TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS last_login_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS last_login_ip TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN IF NOT EXISTS disabled INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE employee_invites ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'employee_activation'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS user_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS employees_user_id_idx ON employees (user_id)`);
    // One-time backfill: every Employee row historically has a matching
    // UserAccount created alongside it (same email), so this recovers the
    // membership link with no ambiguity for rows that predate the column.
    await prisma.$executeRawUnsafe(`UPDATE employees SET user_id = user_accounts.id
      FROM user_accounts
      WHERE employees.user_id = '' AND lower(user_accounts.email) = lower(employees.email)`);
    await prisma.$executeRawUnsafe(`ALTER TABLE employee_invites ADD COLUMN IF NOT EXISTS invite_tenant_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE employee_invites ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE employee_invites ADD COLUMN IF NOT EXISTS permissions TEXT NOT NULL DEFAULT ''`);
    for (const email of platformAdminEmails) {
      await prisma.$executeRawUnsafe(`UPDATE user_accounts SET is_platform_admin = 1 WHERE email = $1 AND is_platform_admin = 1`, email);
    }
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      monthly_price INTEGER NOT NULL DEFAULT 0,
      employee_limit INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN IF NOT EXISTS monthly_price INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN IF NOT EXISTS employee_limit INTEGER NOT NULL DEFAULT 1`);
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN IF NOT EXISTS active INTEGER NOT NULL DEFAULT 1`);
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN IF NOT EXISTS created_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN IF NOT EXISTS updated_at TEXT NOT NULL DEFAULT ''`);
    try {
      await prisma.$executeRawUnsafe(`ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_name_key`);
      await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD CONSTRAINT plans_name_key UNIQUE (name)`);
    } catch (error) {
      console.error("Plans name uniqueness migration failed", error);
    }
    // One-time repair: an earlier deploy of this feature created "plans" with
    // only id/name (English placeholders), before monthly_price/employee_limit
    // existed as columns - those rows got the bare column defaults (0/1) once
    // the columns were added above. Backfill them with the real tier values.
    await prisma.$executeRawUnsafe(
      `UPDATE plans SET name = $1, monthly_price = $2, employee_limit = $3, sort_order = $4, created_at = COALESCE(NULLIF(created_at, ''), 'اليوم'), updated_at = COALESCE(NULLIF(updated_at, ''), 'اليوم') WHERE name = 'Starter'`,
      "باقة البداية",
      249,
      1,
      1
    );
    await prisma.$executeRawUnsafe(
      `UPDATE plans SET name = $1, monthly_price = $2, employee_limit = $3, sort_order = $4, created_at = COALESCE(NULLIF(created_at, ''), 'اليوم'), updated_at = COALESCE(NULLIF(updated_at, ''), 'اليوم') WHERE name = 'Growth'`,
      "باقة النمو",
      499,
      3,
      2
    );
    await prisma.$executeRawUnsafe(
      `UPDATE plans SET name = $1, monthly_price = $2, employee_limit = $3, sort_order = $4, created_at = COALESCE(NULLIF(created_at, ''), 'اليوم'), updated_at = COALESCE(NULLIF(updated_at, ''), 'اليوم') WHERE name = 'Business'`,
      "باقة الأعمال",
      999,
      10,
      3
    );
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL UNIQUE,
      company_name TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      owner_email TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'باقة النمو',
      status TEXT NOT NULL DEFAULT 'تجربة',
      employee_limit INTEGER NOT NULL DEFAULT 3,
      amount INTEGER NOT NULL DEFAULT 0,
      billing_cycle TEXT NOT NULL DEFAULT 'شهري',
      renewal_at TEXT NOT NULL DEFAULT '',
      cancelled_at TEXT NOT NULL DEFAULT '',
      auto_renew_enabled INTEGER NOT NULL DEFAULT 0,
      saved_card_token TEXT NOT NULL DEFAULT '',
      saved_card_last4 TEXT NOT NULL DEFAULT '',
      saved_card_brand TEXT NOT NULL DEFAULT '',
      auto_renew_fail_count INTEGER NOT NULL DEFAULT 0,
      custom_price INTEGER NOT NULL DEFAULT 0,
      custom_price_cycle TEXT NOT NULL DEFAULT '',
      custom_price_plan TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS tenant_id TEXT`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS company_name TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS owner_name TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS owner_email TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'باقة النمو'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'تجربة'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS employee_limit INTEGER NOT NULL DEFAULT 3`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS amount INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS billing_cycle TEXT NOT NULL DEFAULT 'شهري'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS renewal_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS cancelled_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS auto_renew_enabled INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS saved_card_token TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS saved_card_last4 TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS saved_card_brand TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS auto_renew_fail_count INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS custom_price INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS custom_price_cycle TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS custom_price_plan TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS created_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS updated_at TEXT NOT NULL DEFAULT ''`);
    try {
      await prisma.$executeRawUnsafe(`UPDATE subscriptions SET tenant_id = id WHERE tenant_id IS NULL`);
      await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ALTER COLUMN tenant_id SET NOT NULL`);
      await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_tenant_id_key`);
      await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_tenant_id_key UNIQUE (tenant_id)`);
    } catch (error) {
      console.error("Subscriptions tenant_id constraint migration failed", error);
    }
    // The subscriptions table pre-existed in prod (see CREATE TABLE IF NOT
    // EXISTS above) with leftover NOT NULL columns from whatever created it
    // originally (workspace_id, plan_id, ...) - none of them are part of
    // this schema and nothing here writes to them, so every insert violated
    // one NOT NULL constraint after another. Rather than fix these one at a
    // time as each surfaces, find every NOT NULL column outside our known
    // set and relax it in one pass.
    try {
      const knownColumns = [
        "id",
        "tenant_id",
        "company_name",
        "owner_name",
        "owner_email",
        "plan",
        "status",
        "employee_limit",
        "amount",
        "billing_cycle",
        "renewal_at",
        "cancelled_at",
        "auto_renew_enabled",
        "saved_card_token",
        "saved_card_last4",
        "saved_card_brand",
        "auto_renew_fail_count",
        "custom_price",
        "custom_price_cycle",
        "custom_price_plan",
        "created_at",
        "updated_at"
      ];
      const strayColumns = await prisma.$queryRawUnsafe<Array<{ column_name: string }>>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'subscriptions' AND is_nullable = 'NO' AND column_default IS NULL`
      );
      for (const { column_name } of strayColumns) {
        if (knownColumns.includes(column_name)) continue;
        await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ALTER COLUMN "${column_name}" DROP NOT NULL`);
      }
    } catch (error) {
      console.error("Subscriptions stray-column constraint relax failed", error);
    }
    // Same leftover placeholder batch (see plans repair above) included a
    // fourth "Enterprise" row never part of the three-tier design - drop it
    // now that we can confirm no subscription references it.
    await prisma.$executeRawUnsafe(
      `DELETE FROM plans WHERE name = 'Enterprise' AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE subscriptions.plan = plans.name)`
    );
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS subscription_payments (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      amount DOUBLE PRECISION NOT NULL,
      amount_halalas INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'قيد الانتظار',
      moyasar_id TEXT NOT NULL DEFAULT '',
      payment_url TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      completed_at TEXT NOT NULL DEFAULT ''
    )`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS amount DOUBLE PRECISION NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS amount_halalas INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'قيد الانتظار'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS moyasar_id TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS payment_url TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS created_at TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS completed_at TEXT NOT NULL DEFAULT ''`);
    // The plan a checkout is upgrading to is staged here rather than
    // written straight to subscriptions.plan/employee_limit, so a tenant
    // only gets the new plan's benefits once payment actually confirms.
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS plan_name TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS plan_employee_limit INTEGER NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS list_price DOUBLE PRECISION NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS proration_credit_amount DOUBLE PRECISION NOT NULL DEFAULT 0`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS billing_cycle TEXT NOT NULL DEFAULT 'شهري'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS plan_message_quota INTEGER NOT NULL DEFAULT 0`);
    await ensurePostgresPaymentLedgerColumns();

    // Each statement below gets its own try/catch: a single statement
    // failing here (lock contention, a stale connection, anything
    // transient) must never block the unrelated ones around it, and must
    // never be silently absorbed into a generic P2022 somewhere else later
    // - log the real Postgres error right where it happened instead.
    try {
      await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0`);
      const verifyColumn = await prisma.$queryRawUnsafe<Array<{ column_name: string; table_schema: string }>>(
        `SELECT column_name, table_schema FROM information_schema.columns WHERE table_name = 'subscription_payments' AND column_name = 'discount_amount'`
      );
      console.error("discount_amount migration diagnostic: ALTER ran without throwing, verify query returned", JSON.stringify(verifyColumn));
    } catch (error) {
      console.error("subscription_payments.discount_amount column migration failed", error);
    }
    try {
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS discount_codes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        discount_type TEXT NOT NULL,
        discount_value DOUBLE PRECISION NOT NULL,
        max_discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        minimum_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        applicable_plan_ids TEXT NOT NULL DEFAULT '[]',
        new_users_only INTEGER NOT NULL DEFAULT 0,
        first_subscription_only INTEGER NOT NULL DEFAULT 0,
        usage_limit INTEGER NOT NULL DEFAULT -1,
        usage_limit_per_user INTEGER NOT NULL DEFAULT 1,
        used_count INTEGER NOT NULL DEFAULT 0,
        starts_at TEXT NOT NULL DEFAULT '',
        expires_at TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
    } catch (error) {
      console.error("discount_codes table migration failed", error);
    }
    try {
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS discount_code_usages (
        id TEXT PRIMARY KEY,
        discount_code_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL DEFAULT '',
        user_name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        plan_id TEXT NOT NULL DEFAULT '',
        plan_name TEXT NOT NULL DEFAULT '',
        payment_id TEXT NOT NULL UNIQUE,
        subscription_id TEXT NOT NULL DEFAULT '',
        original_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        final_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        payment_status TEXT NOT NULL DEFAULT 'pending',
        used_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      )`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS discount_code_usages_code_tenant_idx ON discount_code_usages (discount_code_id, tenant_id)`);
    } catch (error) {
      console.error("discount_code_usages table migration failed", error);
    }
    return;
  }

  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    initial TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    last_message TEXT NOT NULL,
    status TEXT NOT NULL,
    assignee TEXT NOT NULL,
    unread INTEGER NOT NULL DEFAULT 0,
    window_expired INTEGER NOT NULL DEFAULT 0,
    last_activity_at TEXT NOT NULL DEFAULT '',
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'
  )`);
  const customerColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(customers)`);
  if (!customerColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE customers ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  }
  for (const column of [
    "attr_page_id", "attr_link_id", "attr_button_id", "attr_referrer",
    "attr_utm_source", "attr_utm_medium", "attr_utm_campaign", "attr_utm_content"
  ]) {
    if (!customerColumns.some((existingColumn) => existingColumn.name === column)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE customers ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
    }
  }
  if (!customerColumns.some((column) => column.name === "marketing_opt_out")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE customers ADD COLUMN marketing_opt_out INTEGER NOT NULL DEFAULT 0`);
  }
  if (!customerColumns.some((column) => column.name === "marketing_opt_out_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE customers ADD COLUMN marketing_opt_out_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!customerColumns.some((column) => column.name === "reengagement_sent_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE customers ADD COLUMN reengagement_sent_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!customerColumns.some((column) => column.name === "last_visit_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE customers ADD COLUMN last_visit_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!customerColumns.some((column) => column.name === "visit_count")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE customers ADD COLUMN visit_count INTEGER NOT NULL DEFAULT 0`);
  }
  const conversationColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(conversations)`);
  if (!conversationColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  }
  if (!conversationColumns.some((column) => column.name === "channel")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN channel TEXT NOT NULL DEFAULT 'whatsapp'`);
  }
  if (!conversationColumns.some((column) => column.name === "last_activity_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN last_activity_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "bot_ran_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN bot_ran_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "bot_waiting_node_title")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN bot_waiting_node_title TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "off_hours_notified_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN off_hours_notified_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "rating")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN rating INTEGER NOT NULL DEFAULT 0`);
  }
  if (!conversationColumns.some((column) => column.name === "rating_employee")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN rating_employee TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "rating_requested_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN rating_requested_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "rating_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN rating_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "closed_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN closed_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "pipeline_stage")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN pipeline_stage TEXT NOT NULL DEFAULT 'جديد'`);
  }
  if (!conversationColumns.some((column) => column.name === "deal_value")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN deal_value REAL NOT NULL DEFAULT 0`);
  }
  if (!conversationColumns.some((column) => column.name === "attr_page_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN attr_page_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "attr_link_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN attr_link_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "attr_button_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN attr_button_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "attr_referrer")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN attr_referrer TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "attr_utm_source")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN attr_utm_source TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "attr_utm_medium")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN attr_utm_medium TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "attr_utm_campaign")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN attr_utm_campaign TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "attr_utm_content")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN attr_utm_content TEXT NOT NULL DEFAULT ''`);
  }
  if (!conversationColumns.some((column) => column.name === "escalated_for_message_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE conversations ADD COLUMN escalated_for_message_id TEXT NOT NULL DEFAULT ''`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS link_clicks (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    page_id TEXT NOT NULL,
    link_id TEXT NOT NULL,
    button_id TEXT NOT NULL DEFAULT '',
    referrer TEXT NOT NULL DEFAULT '',
    utm_source TEXT NOT NULL DEFAULT '',
    utm_medium TEXT NOT NULL DEFAULT '',
    utm_campaign TEXT NOT NULL DEFAULT '',
    utm_content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    matched_conversation_id TEXT NOT NULL DEFAULT ''
  )`);
  const linkClickColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(link_clicks)`);
  if (!linkClickColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE link_clicks ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  }
  if (!linkClickColumns.some((column) => column.name === "button_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE link_clicks ADD COLUMN button_id TEXT NOT NULL DEFAULT ''`);
  }
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS link_clicks_tenant_id_created_at_idx ON link_clicks (tenant_id, created_at)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS admin_action_logs (
    id TEXT PRIMARY KEY,
    admin_user_id TEXT NOT NULL,
    admin_email TEXT NOT NULL,
    admin_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS admin_action_logs_admin_user_id_created_at_idx ON admin_action_logs (admin_user_id, created_at)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS admin_action_logs_target_type_target_id_idx ON admin_action_logs (target_type, target_id)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS renewal_followups (
    tenant_id TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'new',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    text TEXT NOT NULL,
    time TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    attachment_type TEXT NOT NULL DEFAULT '',
    attachment_url TEXT NOT NULL DEFAULT '',
    attachment_name TEXT NOT NULL DEFAULT '',
    attachment_mime TEXT NOT NULL DEFAULT '',
    meta_media_id TEXT NOT NULL DEFAULT '',
    source_type TEXT NOT NULL DEFAULT '',
    source_id TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    source_label TEXT NOT NULL DEFAULT '',
    reply_to_message_id TEXT NOT NULL DEFAULT '',
    reply_to_text TEXT NOT NULL DEFAULT '',
    reply_to_author TEXT NOT NULL DEFAULT '',
    delivery_status TEXT NOT NULL DEFAULT '',
    delivery_error TEXT NOT NULL DEFAULT ''
  )`);
  const messageColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(messages)`);
  if (!messageColumns.some((column) => column.name === "created_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN created_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!messageColumns.some((column) => column.name === "author")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN author TEXT NOT NULL DEFAULT ''`);
  }
  for (const columnName of ["attachment_type", "attachment_url", "attachment_name", "attachment_mime", "meta_media_id", "source_type", "source_id", "source_url", "source_label", "reply_to_message_id", "reply_to_text", "reply_to_author", "delivery_status", "delivery_error", "transcript"]) {
    if (!messageColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE messages ADD COLUMN ${columnName} TEXT NOT NULL DEFAULT ''`);
    }
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS employees (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    status TEXT NOT NULL,
    permissions TEXT NOT NULL,
    email TEXT NOT NULL,
    initial TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    user_id TEXT NOT NULL DEFAULT ''
  )`);
  const employeeColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(employees)`);
  if (!employeeColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE employees ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  }
  if (!employeeColumns.some((column) => column.name === "user_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE employees ADD COLUMN user_id TEXT NOT NULL DEFAULT ''`);
  }
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS employees_user_id_idx ON employees (user_id)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    name TEXT NOT NULL,
    lead TEXT NOT NULL,
    routing TEXT NOT NULL
  )`);
  const teamColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(teams)`);
  if (!teamColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE teams ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  }
  if (!teamColumns.some((column) => column.name === "co_leads")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE teams ADD COLUMN co_leads TEXT NOT NULL DEFAULT ''`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS team_members (
    team_id TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    PRIMARY KEY (team_id, employee_id)
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    description TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'
  )`);
  const tagColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(tags)`);
  if (!tagColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE tags ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS conversation_tags (
    conversation_id TEXT NOT NULL,
    tag_name TEXT NOT NULL,
    PRIMARY KEY (conversation_id, tag_name)
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS templates (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    name TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'MARKETING',
    language TEXT NOT NULL,
    status TEXT NOT NULL,
    header_type TEXT NOT NULL DEFAULT 'NONE',
    header_text TEXT NOT NULL DEFAULT '',
    header_media TEXT NOT NULL DEFAULT '',
    footer TEXT NOT NULL DEFAULT '',
    button_type TEXT NOT NULL DEFAULT 'NONE',
    button_text TEXT NOT NULL DEFAULT '',
    button_phone TEXT NOT NULL DEFAULT '',
    button_url TEXT NOT NULL DEFAULT '',
    meta_id TEXT NOT NULL DEFAULT '',
    synced_at TEXT NOT NULL DEFAULT '-',
    last_used TEXT NOT NULL,
    UNIQUE(name, tenant_id)
  )`);
  const templateColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(templates)`);
  if (!templateColumns.some((column) => column.name === "id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE templates RENAME TO templates_old`);
    await prisma.$executeRawUnsafe(`CREATE TABLE templates (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
      name TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'MARKETING',
      language TEXT NOT NULL,
      status TEXT NOT NULL,
      header_type TEXT NOT NULL DEFAULT 'NONE',
      header_text TEXT NOT NULL DEFAULT '',
      header_media TEXT NOT NULL DEFAULT '',
      footer TEXT NOT NULL DEFAULT '',
      button_type TEXT NOT NULL DEFAULT 'NONE',
      button_text TEXT NOT NULL DEFAULT '',
      button_phone TEXT NOT NULL DEFAULT '',
      button_url TEXT NOT NULL DEFAULT '',
      meta_id TEXT NOT NULL DEFAULT '',
      synced_at TEXT NOT NULL DEFAULT '-',
      last_used TEXT NOT NULL,
      UNIQUE(name, tenant_id)
    )`);
    await prisma.$executeRawUnsafe(`INSERT INTO templates (id, tenant_id, name, message, type, category, language, status, header_type, header_text, header_media, footer, button_type, button_text, button_phone, button_url, meta_id, synced_at, last_used)
      SELECT 'tmpl-tenant-demo-' || name, 'tenant-demo', name, message, type, category, language, status, header_type, header_text, header_media, footer, button_type, button_text, button_phone, button_url, meta_id, synced_at, last_used FROM templates_old`);
    await prisma.$executeRawUnsafe(`DROP TABLE templates_old`);
  }
  if (isPostgresDatabase) {
    await prisma.$executeRawUnsafe(`ALTER TABLE templates ADD COLUMN IF NOT EXISTS header_media_data_url TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`ALTER TABLE templates ADD COLUMN IF NOT EXISTS media_token TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS templates_media_token_idx ON templates(media_token)`);
  } else if (!templateColumns.some((column) => column.name === "header_media_data_url")) {
    // SQLite has no "ADD COLUMN IF NOT EXISTS" - guard with the same
    // PRAGMA table_info check used for the templates table above.
    await prisma.$executeRawUnsafe(`ALTER TABLE templates ADD COLUMN header_media_data_url TEXT NOT NULL DEFAULT ''`);
  }
  if (!isPostgresDatabase && !templateColumns.some((column) => column.name === "media_token")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE templates ADD COLUMN media_token TEXT NOT NULL DEFAULT ''`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS templates_media_token_idx ON templates(media_token)`);
  }
  // Backfill: any template that already has header media but no token yet
  // (pre-existing rows from before this column existed) needs one now, or
  // its public media URL (constructed from mediaToken) would be empty and
  // break WhatsApp's fetch of an already-approved template's header image.
  const templatesNeedingToken = await prisma.template.findMany({
    where: { mediaToken: "", NOT: { headerMediaDataUrl: "" } },
    select: { id: true }
  });
  for (const row of templatesNeedingToken) {
    await prisma.template.update({ where: { id: row.id }, data: { mediaToken: randomUUID() } }).catch(() => {});
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS quick_replies (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    shortcut TEXT NOT NULL,
    text TEXT NOT NULL,
    team TEXT NOT NULL,
    usage INTEGER NOT NULL DEFAULT 0
  )`);
  const quickReplyColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(quick_replies)`);
  if (!quickReplyColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE quick_replies ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS automation_rules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    trigger TEXT NOT NULL DEFAULT 'رسالة واردة',
    action TEXT NOT NULL DEFAULT 'تعيين المحادثة',
    target TEXT NOT NULL DEFAULT 'بدون موظف',
    delay_minutes INTEGER NOT NULL DEFAULT 0,
    conditions_json TEXT NOT NULL DEFAULT '[]',
    actions_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1
  )`);
  const automationColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(automation_rules)`);
  const automationTextColumns = [
    ["trigger", "رسالة واردة"],
    ["action", "تعيين المحادثة"],
    ["target", "بدون موظف"]
  ];
  for (const [columnName, defaultValue] of automationTextColumns) {
    if (!automationColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE automation_rules ADD COLUMN ${columnName} TEXT NOT NULL DEFAULT '${defaultValue}'`);
    }
  }
  if (!automationColumns.some((column) => column.name === "delay_minutes")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE automation_rules ADD COLUMN delay_minutes INTEGER NOT NULL DEFAULT 0`);
  }
  for (const columnName of ["conditions_json", "actions_json"]) {
    if (!automationColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE automation_rules ADD COLUMN ${columnName} TEXT NOT NULL DEFAULT '[]'`);
    }
  }
  if (!automationColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE automation_rules ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS automation_queue (
    id TEXT PRIMARY KEY,
    rule_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    run_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sent INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    progress TEXT NOT NULL,
    status TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  const campaignColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(campaigns)`);
  const campaignTextColumns = [
    ["tenant_id", "tenant-demo"],
    ["channel", "whatsapp"],
    ["template_name", ""],
    ["language", "ar"],
    ["scheduled_at", ""],
    ["header_media_data_url", ""],
    ["recurrence_id", ""]
  ];
  for (const [columnName, defaultValue] of campaignTextColumns) {
    if (!campaignColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN ${columnName} TEXT NOT NULL DEFAULT '${defaultValue}'`);
    }
  }
  if (!campaignColumns.some((column) => column.name === "link_tracking_enabled")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN link_tracking_enabled INTEGER NOT NULL DEFAULT 0`);
  }
  if (!campaignColumns.some((column) => column.name === "destination_url")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN destination_url TEXT NOT NULL DEFAULT ''`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_recipients (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    phone TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'قيد الإرسال',
    error TEXT NOT NULL DEFAULT '',
    message_id TEXT NOT NULL DEFAULT '',
    sent_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  const campaignRecipientColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(campaign_recipients)`);
  for (const columnName of ["tracking_code", "read_at", "clicked_at", "delivery_error"]) {
    if (!campaignRecipientColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE campaign_recipients ADD COLUMN ${columnName} TEXT NOT NULL DEFAULT ''`);
    }
  }
  if (!campaignRecipientColumns.some((column) => column.name === "delivery_failed")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE campaign_recipients ADD COLUMN delivery_failed INTEGER NOT NULL DEFAULT 0`);
  }
  if (!campaignRecipientColumns.some((column) => column.name === "click_count")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE campaign_recipients ADD COLUMN click_count INTEGER NOT NULL DEFAULT 0`);
  }
  const campaignNoteColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(campaigns)`);
  for (const columnName of ["description", "tags"]) {
    if (!campaignNoteColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE campaigns ADD COLUMN ${columnName} TEXT NOT NULL DEFAULT ''`);
    }
  }
  for (const columnName of ["delivered_at", "replied_at", "claimed_at"]) {
    if (!campaignRecipientColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE campaign_recipients ADD COLUMN ${columnName} TEXT NOT NULL DEFAULT ''`);
    }
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_balance_entries (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    campaign_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'usage',
    messages INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS campaign_balance_entries_tenant_id_created_at_idx ON campaign_balance_entries(tenant_id, created_at)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS campaign_balance_entries_campaign_id_idx ON campaign_balance_entries(campaign_id)`);
  await backfillCampaignBalanceEntries();
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS campaign_recipients_tracking_code_idx ON campaign_recipients(tracking_code)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_balances (
    tenant_id TEXT PRIMARY KEY,
    balance INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`);
  const campaignBalanceColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(campaign_balances)`);
  if (!campaignBalanceColumns.some((column) => column.name === "last_top_up_amount")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE campaign_balances ADD COLUMN last_top_up_amount INTEGER NOT NULL DEFAULT 0`);
  }
  if (!campaignBalanceColumns.some((column) => column.name === "purchased_balance")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE campaign_balances ADD COLUMN purchased_balance INTEGER NOT NULL DEFAULT -1`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_key ON push_subscriptions(endpoint)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS push_subscriptions_tenant_id_idx ON push_subscriptions(tenant_id)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx ON push_subscriptions(user_id)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_recipient_clicks (
    id TEXT PRIMARY KEY,
    recipient_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    clicked_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS campaign_recipient_clicks_recipient_id_idx ON campaign_recipient_clicks(recipient_id)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS campaign_recipient_clicks_tenant_id_idx ON campaign_recipient_clicks(tenant_id)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_recurrences (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    template_name TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'ar',
    header_media_data_url TEXT NOT NULL DEFAULT '',
    recipients_json TEXT NOT NULL,
    interval_days INTEGER NOT NULL,
    next_run_at TEXT NOT NULL,
    end_at TEXT NOT NULL DEFAULT '',
    occurrences INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'نشطة',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS segments (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    tag_names TEXT NOT NULL DEFAULT '',
    inactive_days INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  const segmentColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(segments)`);
  for (const columnName of ["source_campaign_id", "engagement_bucket", "engagement_date_from", "engagement_date_to"]) {
    if (!segmentColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE segments ADD COLUMN ${columnName} TEXT NOT NULL DEFAULT ''`);
    }
  }
  if (!segmentColumns.some((column) => column.name === "engagement_click_count")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE segments ADD COLUMN engagement_click_count INTEGER NOT NULL DEFAULT 0`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS conversation_insights (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL,
    intent TEXT NOT NULL DEFAULT '',
    satisfaction_level TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS conversation_summary_queue (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    key_hash TEXT NOT NULL UNIQUE,
    key_prefix TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL DEFAULT ''
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS webhooks (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    url TEXT NOT NULL,
    secret TEXT NOT NULL,
    events TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id TEXT PRIMARY KEY,
    webhook_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    event TEXT NOT NULL,
    http_status INTEGER NOT NULL DEFAULT 0,
    success INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS tenant_preferences (
    tenant_id TEXT PRIMARY KEY,
    leads_pipeline_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  )`);
  const tenantPreferenceColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(tenant_preferences)`);
  for (const columnName of ["brand_name", "brand_logo_data_url", "brand_color", "reengagement_template_name", "off_hours_auto_reply_message"]) {
    if (!tenantPreferenceColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE tenant_preferences ADD COLUMN ${columnName} TEXT NOT NULL DEFAULT ''`);
    }
  }
  if (!tenantPreferenceColumns.some((column) => column.name === "reengagement_enabled")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE tenant_preferences ADD COLUMN reengagement_enabled INTEGER NOT NULL DEFAULT 0`);
  }
  if (!tenantPreferenceColumns.some((column) => column.name === "reengagement_days")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE tenant_preferences ADD COLUMN reengagement_days INTEGER NOT NULL DEFAULT 30`);
  }
  if (!tenantPreferenceColumns.some((column) => column.name === "off_hours_auto_reply_enabled")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE tenant_preferences ADD COLUMN off_hours_auto_reply_enabled INTEGER NOT NULL DEFAULT 0`);
  }
  if (!tenantPreferenceColumns.some((column) => column.name === "escalation_minutes")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE tenant_preferences ADD COLUMN escalation_minutes INTEGER NOT NULL DEFAULT 30`);
  }
  if (!tenantPreferenceColumns.some((column) => column.name === "escalation_enabled")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE tenant_preferences ADD COLUMN escalation_enabled INTEGER NOT NULL DEFAULT 1`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS campaign_payments (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    messages INTEGER NOT NULL,
    amount REAL NOT NULL,
    amount_halalas INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'قيد الانتظار',
    moyasar_id TEXT NOT NULL DEFAULT '',
    payment_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    completed_at TEXT NOT NULL DEFAULT ''
  )`);
  const campaignPaymentColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(campaign_payments)`);
  if (!campaignPaymentColumns.some((column) => column.name === "amount_halalas")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE campaign_payments ADD COLUMN amount_halalas INTEGER NOT NULL DEFAULT 0`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS work_schedules (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    team TEXT NOT NULL,
    days TEXT NOT NULL,
    start TEXT NOT NULL,
    end TEXT NOT NULL,
    status TEXT NOT NULL,
    holidays TEXT NOT NULL
  )`);
  const workScheduleColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(work_schedules)`);
  if (!workScheduleColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE work_schedules ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS integration_settings (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    business_name TEXT NOT NULL,
    waba_name TEXT NOT NULL,
    phone_number TEXT NOT NULL,
    phone_number_id TEXT NOT NULL,
    waba_id TEXT NOT NULL,
    app_id TEXT NOT NULL,
    config_id TEXT NOT NULL DEFAULT '',
    verify_token TEXT NOT NULL,
    access_token TEXT NOT NULL,
    x_consumer_key TEXT NOT NULL DEFAULT '',
    x_consumer_secret TEXT NOT NULL DEFAULT '',
    x_bearer_token TEXT NOT NULL DEFAULT '',
    x_access_token TEXT NOT NULL DEFAULT '',
    x_access_token_secret TEXT NOT NULL DEFAULT '',
    google_account_id TEXT NOT NULL DEFAULT '',
    google_location_id TEXT NOT NULL DEFAULT '',
    google_refresh_token TEXT NOT NULL DEFAULT '',
    webhook_url TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  const integrationSettingColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(integration_settings)`);
  if (!integrationSettingColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE integration_settings ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`UPDATE integration_settings SET tenant_id = substr(id, 1, instr(id, ':') - 1) WHERE instr(id, ':') > 0`);
  }
  for (const statement of [
    `ALTER TABLE integration_settings ADD COLUMN x_consumer_key TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN x_consumer_secret TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN x_bearer_token TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN x_access_token TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN x_access_token_secret TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN google_account_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN google_location_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN google_refresh_token TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN x_mentions_rate_limited_until TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN x_dm_rate_limited_until TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN x_dm_synced_until_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN x_mentions_synced_until_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN youtube_channel_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN youtube_channel_title TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN youtube_refresh_token TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN youtube_token_expires_at TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN youtube_comments_synced_at TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN linkedin_org_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN linkedin_org_name TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN linkedin_refresh_token TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN linkedin_token_expires_at TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN linkedin_comments_synced_at TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN lead_ads_enabled INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE integration_settings ADD COLUMN lead_welcome_template_name TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN snapchat_ad_account_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN snapchat_organization_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN snapchat_org_name TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN snapchat_refresh_token TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN snapchat_token_expires_at TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN snapchat_leads_synced_at TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE integration_settings ADD COLUMN whatsapp_payment_issue_at TEXT NOT NULL DEFAULT ''`
  ]) {
    try {
      await prisma.$executeRawUnsafe(statement);
    } catch {
      // Existing databases already have this column.
    }
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL,
    source_id TEXT NOT NULL DEFAULT '',
    form_id TEXT NOT NULL DEFAULT '',
    form_name TEXT NOT NULL DEFAULT '',
    campaign_id TEXT NOT NULL DEFAULT '',
    ad_account_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    answers_json TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS leads_tenant_id_idx ON leads(tenant_id)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS leads_tenant_id_source_idx ON leads(tenant_id, source)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS leads_tenant_id_created_at_idx ON leads(tenant_id, created_at)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS email_integrations (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    sender_name TEXT NOT NULL DEFAULT '',
    email_address TEXT NOT NULL DEFAULT '',
    webhook_secret TEXT NOT NULL DEFAULT '',
    access_token TEXT NOT NULL DEFAULT '',
    refresh_token TEXT NOT NULL DEFAULT '',
    token_expires_at TEXT NOT NULL DEFAULT '',
    last_synced_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`);
  const emailIntegrationColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(email_integrations)`);
  if (!emailIntegrationColumns.some((column) => column.name === "tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE email_integrations ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'tenant-demo'`);
    await prisma.$executeRawUnsafe(`UPDATE email_integrations SET tenant_id = substr(id, 7) WHERE id LIKE 'email:%' AND length(id) > 6`);
  }
  if (!emailIntegrationColumns.some((column) => column.name === "sender_name")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE email_integrations ADD COLUMN sender_name TEXT NOT NULL DEFAULT ''`);
  }
  if (!emailIntegrationColumns.some((column) => column.name === "last_synced_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE email_integrations ADD COLUMN last_synced_at TEXT NOT NULL DEFAULT ''`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS user_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    tenant_id TEXT NOT NULL DEFAULT 'tenant-demo',
    profile_logo TEXT NOT NULL DEFAULT '',
    is_platform_admin INTEGER NOT NULL DEFAULT 0,
    session_version INTEGER NOT NULL DEFAULT 0,
    last_login_at TEXT NOT NULL DEFAULT '',
    last_login_ip TEXT NOT NULL DEFAULT '',
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);
  const userAccountColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(user_accounts)`);
  if (!userAccountColumns.some((column) => column.name === "is_platform_admin")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN is_platform_admin INTEGER NOT NULL DEFAULT 0`);
  }
  if (!userAccountColumns.some((column) => column.name === "session_version")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0`);
  }
  if (!userAccountColumns.some((column) => column.name === "profile_logo")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN profile_logo TEXT NOT NULL DEFAULT ''`);
  }
  if (!userAccountColumns.some((column) => column.name === "last_login_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN last_login_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!userAccountColumns.some((column) => column.name === "last_login_ip")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN last_login_ip TEXT NOT NULL DEFAULT ''`);
  }
  if (!userAccountColumns.some((column) => column.name === "disabled")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0`);
  }
  if (!userAccountColumns.some((column) => column.name === "failed_login_attempts")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0`);
  }
  if (!userAccountColumns.some((column) => column.name === "locked_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN locked_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!userAccountColumns.some((column) => column.name === "two_factor_enabled")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE user_accounts ADD COLUMN two_factor_enabled INTEGER NOT NULL DEFAULT 0`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS two_factor_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS two_factor_codes_user_id_idx ON two_factor_codes(user_id)`
  );
  // One-time backfill: every Employee row historically has a matching
  // UserAccount created alongside it (same email), so this recovers the
  // membership link with no ambiguity for rows that predate the column.
  await prisma.$executeRawUnsafe(`UPDATE employees SET user_id = (
    SELECT id FROM user_accounts WHERE lower(user_accounts.email) = lower(employees.email) LIMIT 1
  ) WHERE user_id = ''`);
  for (const email of platformAdminEmails) {
    await prisma.$executeRawUnsafe(`UPDATE user_accounts SET is_platform_admin = 1 WHERE email = ? AND is_platform_admin = 1`, email);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS employee_invites (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'employee_activation',
    invite_tenant_id TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    permissions TEXT NOT NULL DEFAULT ''
  )`);
  const employeeInviteColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(employee_invites)`);
  if (!employeeInviteColumns.some((column) => column.name === "purpose")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE employee_invites ADD COLUMN purpose TEXT NOT NULL DEFAULT 'employee_activation'`);
  }
  if (!employeeInviteColumns.some((column) => column.name === "invite_tenant_id")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE employee_invites ADD COLUMN invite_tenant_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!employeeInviteColumns.some((column) => column.name === "role")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE employee_invites ADD COLUMN role TEXT NOT NULL DEFAULT ''`);
  }
  if (!employeeInviteColumns.some((column) => column.name === "permissions")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE employee_invites ADD COLUMN permissions TEXT NOT NULL DEFAULT ''`);
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS provider_clients (
    id TEXT PRIMARY KEY,
    company TEXT NOT NULL,
    owner TEXT NOT NULL,
    plan TEXT NOT NULL,
    status TEXT NOT NULL,
    subscription_status TEXT NOT NULL,
    renewal TEXT NOT NULL,
    phone TEXT NOT NULL,
    waba_id TEXT NOT NULL,
    conversations INTEGER NOT NULL DEFAULT 0,
    employees INTEGER NOT NULL DEFAULT 0,
    last_activity TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS provider_subscriptions (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    client_name TEXT NOT NULL,
    plan TEXT NOT NULL,
    status TEXT NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    renewal TEXT NOT NULL,
    billing_cycle TEXT NOT NULL,
    payment_method TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS admin_logs (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    client_id TEXT NOT NULL,
    client_name TEXT NOT NULL,
    source TEXT NOT NULL,
    level TEXT NOT NULL,
    message TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    monthly_price INTEGER NOT NULL DEFAULT 0,
    employee_limit INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  const planColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(plans)`);
  for (const columnName of ["ai_daily_limit", "ai_monthly_limit"]) {
    if (!planColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN ${columnName} INTEGER NOT NULL DEFAULT 0`);
    }
  }
  if (!planColumns.some((column) => column.name === "allowed_channels")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN allowed_channels TEXT NOT NULL DEFAULT '*'`);
  }
  if (!planColumns.some((column) => column.name === "message_quota")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN message_quota INTEGER NOT NULL DEFAULT 0`);
  }
  if (!planColumns.some((column) => column.name === "feature_items_ar")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN feature_items_ar TEXT NOT NULL DEFAULT ''`);
  }
  if (!planColumns.some((column) => column.name === "feature_items_en")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN feature_items_en TEXT NOT NULL DEFAULT ''`);
  }
  if (!planColumns.some((column) => column.name === "email_quota")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE plans ADD COLUMN email_quota INTEGER NOT NULL DEFAULT -1`);
  }
  await applyPricingTierRestructure();
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL UNIQUE,
    company_name TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    owner_email TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT 'باقة النمو',
    status TEXT NOT NULL DEFAULT 'تجربة',
    employee_limit INTEGER NOT NULL DEFAULT 3,
    amount INTEGER NOT NULL DEFAULT 0,
    billing_cycle TEXT NOT NULL DEFAULT 'شهري',
    renewal_at TEXT NOT NULL DEFAULT '',
    cancelled_at TEXT NOT NULL DEFAULT '',
    auto_renew_enabled INTEGER NOT NULL DEFAULT 0,
    saved_card_token TEXT NOT NULL DEFAULT '',
    saved_card_last4 TEXT NOT NULL DEFAULT '',
    saved_card_brand TEXT NOT NULL DEFAULT '',
    auto_renew_fail_count INTEGER NOT NULL DEFAULT 0,
    custom_price INTEGER NOT NULL DEFAULT 0,
    custom_price_cycle TEXT NOT NULL DEFAULT '',
    custom_price_plan TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  const subscriptionColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(subscriptions)`);
  if (!subscriptionColumns.some((column) => column.name === "cancelled_at")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN cancelled_at TEXT NOT NULL DEFAULT ''`);
  }
  for (const [columnName, ddl] of [
    ["auto_renew_enabled", "INTEGER NOT NULL DEFAULT 0"],
    ["saved_card_token", "TEXT NOT NULL DEFAULT ''"],
    ["saved_card_last4", "TEXT NOT NULL DEFAULT ''"],
    ["saved_card_brand", "TEXT NOT NULL DEFAULT ''"],
    ["auto_renew_fail_count", "INTEGER NOT NULL DEFAULT 0"],
    ["custom_price", "INTEGER NOT NULL DEFAULT 0"],
    ["custom_price_cycle", "TEXT NOT NULL DEFAULT ''"],
    ["custom_price_plan", "TEXT NOT NULL DEFAULT ''"]
  ]) {
    if (!subscriptionColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE subscriptions ADD COLUMN ${columnName} ${ddl}`);
    }
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS subscription_payments (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    amount REAL NOT NULL,
    amount_halalas INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'قيد الانتظار',
    moyasar_id TEXT NOT NULL DEFAULT '',
    payment_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    completed_at TEXT NOT NULL DEFAULT '',
    plan_name TEXT NOT NULL DEFAULT '',
    plan_employee_limit INTEGER NOT NULL DEFAULT 0,
    list_price REAL NOT NULL DEFAULT 0,
    proration_credit_amount REAL NOT NULL DEFAULT 0,
    billing_cycle TEXT NOT NULL DEFAULT 'شهري',
    plan_message_quota INTEGER NOT NULL DEFAULT 0
  )`);
  const subscriptionPaymentColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(subscription_payments)`);
  if (!subscriptionPaymentColumns.some((column) => column.name === "amount_halalas")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN amount_halalas INTEGER NOT NULL DEFAULT 0`);
  }
  if (!subscriptionPaymentColumns.some((column) => column.name === "plan_name")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN plan_name TEXT NOT NULL DEFAULT ''`);
  }
  if (!subscriptionPaymentColumns.some((column) => column.name === "plan_employee_limit")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN plan_employee_limit INTEGER NOT NULL DEFAULT 0`);
  }
  if (!subscriptionPaymentColumns.some((column) => column.name === "list_price")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN list_price REAL NOT NULL DEFAULT 0`);
  }
  if (!subscriptionPaymentColumns.some((column) => column.name === "proration_credit_amount")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN proration_credit_amount REAL NOT NULL DEFAULT 0`);
  }
  if (!subscriptionPaymentColumns.some((column) => column.name === "discount_amount")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0`);
  }
  if (!subscriptionPaymentColumns.some((column) => column.name === "billing_cycle")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN billing_cycle TEXT NOT NULL DEFAULT 'شهري'`);
  }
  if (!subscriptionPaymentColumns.some((column) => column.name === "plan_message_quota")) {
    await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN plan_message_quota INTEGER NOT NULL DEFAULT 0`);
  }
  // subscriptions, subscription_payments and campaign_payments all exist by
  // this point - add the payment-ledger columns to each.
  await ensureSqlitePaymentLedgerColumns();
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS discount_codes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    discount_type TEXT NOT NULL,
    discount_value REAL NOT NULL,
    max_discount_amount REAL NOT NULL DEFAULT 0,
    minimum_amount REAL NOT NULL DEFAULT 0,
    applicable_plan_ids TEXT NOT NULL DEFAULT '[]',
    new_users_only INTEGER NOT NULL DEFAULT 0,
    first_subscription_only INTEGER NOT NULL DEFAULT 0,
    usage_limit INTEGER NOT NULL DEFAULT -1,
    usage_limit_per_user INTEGER NOT NULL DEFAULT 1,
    used_count INTEGER NOT NULL DEFAULT 0,
    starts_at TEXT NOT NULL DEFAULT '',
    expires_at TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS discount_code_usages (
    id TEXT PRIMARY KEY,
    discount_code_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    user_name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    plan_id TEXT NOT NULL DEFAULT '',
    plan_name TEXT NOT NULL DEFAULT '',
    payment_id TEXT NOT NULL UNIQUE,
    subscription_id TEXT NOT NULL DEFAULT '',
    original_amount REAL NOT NULL DEFAULT 0,
    discount_amount REAL NOT NULL DEFAULT 0,
    final_amount REAL NOT NULL DEFAULT 0,
    payment_status TEXT NOT NULL DEFAULT 'pending',
    used_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS discount_code_usages_code_tenant_idx ON discount_code_usages (discount_code_id, tenant_id)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS bot_settings (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL UNIQUE,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    enabled INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS bot_nodes (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    position INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    canvas_x REAL NOT NULL DEFAULT 0,
    canvas_y REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`);
  const botNodeColumns = await prisma.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(bot_nodes)`);
  for (const columnName of ["canvas_x", "canvas_y"]) {
    if (!botNodeColumns.some((column) => column.name === columnName)) {
      await prisma.$executeRawUnsafe(`ALTER TABLE bot_nodes ADD COLUMN ${columnName} REAL NOT NULL DEFAULT 0`);
    }
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS knowledge_base_entries (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    question TEXT NOT NULL DEFAULT '',
    answer TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS support_tickets (
    id TEXT PRIMARY KEY,
    ticket_number TEXT NOT NULL UNIQUE,
    tenant_id TEXT NOT NULL,
    created_by_user_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL DEFAULT '',
    created_by_email TEXT NOT NULL DEFAULT '',
    company_name TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'other',
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'new',
    assigned_agent_id TEXT NOT NULL DEFAULT '',
    assigned_agent_name TEXT NOT NULL DEFAULT '',
    related_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_customer_reply_at TEXT NOT NULL DEFAULT '',
    last_agent_reply_at TEXT NOT NULL DEFAULT '',
    resolved_at TEXT NOT NULL DEFAULT '',
    closed_at TEXT NOT NULL DEFAULT ''
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS support_ticket_messages (
    id TEXT PRIMARY KEY,
    ticket_id TEXT NOT NULL,
    sender_type TEXT NOT NULL,
    sender_user_id TEXT NOT NULL DEFAULT '',
    sender_name TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    is_internal INTEGER NOT NULL DEFAULT 0,
    attachment_type TEXT NOT NULL DEFAULT '',
    attachment_url TEXT NOT NULL DEFAULT '',
    attachment_name TEXT NOT NULL DEFAULT '',
    attachment_mime TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS support_ticket_counter (
    id TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 10000
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS support_tickets_tenant_id_status_idx ON support_tickets(tenant_id, status)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS support_tickets_status_priority_idx ON support_tickets(status, priority)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS support_tickets_assigned_agent_id_idx ON support_tickets(assigned_agent_id)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS support_ticket_messages_ticket_id_created_at_idx ON support_ticket_messages(ticket_id, created_at)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS feature_requests (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    created_by_user_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL DEFAULT '',
    company_name TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    rejection_reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    resolved_at TEXT NOT NULL DEFAULT ''
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS feature_requests_tenant_id_status_idx ON feature_requests(tenant_id, status)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS feature_requests_status_idx ON feature_requests(status)`);
}

/**
 * runSchemaMigrations() is hundreds of ALTER/CREATE TABLE IF NOT EXISTS
 * statements - idempotent, but expensive to replay on every call. It was
 * being invoked directly (uncached) from 30+ call sites across the app,
 * so nearly every request - including every inbound channel webhook -
 * re-ran the entire migration list against Postgres. Cache it per
 * serverless instance the same way seedDatabase() already is below.
 */
let discountCodesSchemaPromise: Promise<void> | null = null;

/**
 * Standalone, independent of runSchemaMigrations() - added as an incident
 * fix after the discount_amount/discount_codes additions inside that giant
 * function consistently failed to apply in production for a reason that
 * could not be pinned down from logs alone (ensureSchema() resolved
 * without throwing, yet the column/table never existed). Runs its own
 * small, self-contained, always-attempted DDL set, memoized the same way,
 * so it cannot be silently skipped by anything happening elsewhere in the
 * larger migration function.
 */
async function ensureDiscountCodesSchema() {
  discountCodesSchemaPromise ??= (async () => {
    if (!isPostgresDatabase) return;
    try {
      await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0`);
      await prisma.$executeRawUnsafe(`ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS promo_code TEXT NOT NULL DEFAULT ''`);
    } catch (error) {
      console.error("[incident-fix] subscription_payments discount columns migration failed", error);
    }
    try {
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS discount_codes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        discount_type TEXT NOT NULL,
        discount_value DOUBLE PRECISION NOT NULL,
        max_discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        minimum_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        applicable_plan_ids TEXT NOT NULL DEFAULT '[]',
        new_users_only INTEGER NOT NULL DEFAULT 0,
        first_subscription_only INTEGER NOT NULL DEFAULT 0,
        usage_limit INTEGER NOT NULL DEFAULT -1,
        usage_limit_per_user INTEGER NOT NULL DEFAULT 1,
        used_count INTEGER NOT NULL DEFAULT 0,
        starts_at TEXT NOT NULL DEFAULT '',
        expires_at TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
    } catch (error) {
      console.error("[incident-fix] discount_codes table migration failed", error);
    }
    try {
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS discount_code_usages (
        id TEXT PRIMARY KEY,
        discount_code_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL DEFAULT '',
        user_name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        plan_id TEXT NOT NULL DEFAULT '',
        plan_name TEXT NOT NULL DEFAULT '',
        payment_id TEXT NOT NULL UNIQUE,
        subscription_id TEXT NOT NULL DEFAULT '',
        original_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        final_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
        payment_status TEXT NOT NULL DEFAULT 'pending',
        used_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      )`);
      await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS discount_code_usages_code_tenant_idx ON discount_code_usages (discount_code_id, tenant_id)`);
    } catch (error) {
      console.error("[incident-fix] discount_code_usages table migration failed", error);
    }
  })().catch((error) => {
    discountCodesSchemaPromise = null;
    throw error;
  });
  await discountCodesSchemaPromise;
}

/** One ledger row for every campaign that already sent messages before the usage ledger existed. Safe to repeat. */
export async function backfillCampaignBalanceEntries() {
  await prisma.$executeRawUnsafe(`INSERT INTO campaign_balance_entries (id, tenant_id, campaign_id, kind, messages, note, created_at, updated_at)
SELECT 'usage-' || c.id, c.tenant_id, c.id, 'usage', -c.sent, c.name, c.updated_at, c.updated_at
FROM campaigns c
WHERE c.sent > 0 AND NOT EXISTS (SELECT 1 FROM campaign_balance_entries e WHERE e.id = 'usage-' || c.id)`);
}

export async function ensureSchema() {
  await ensureDiscountCodesSchema();
  schemaPromise ??= runSchemaMigrations().then(ensureAiSchema).then(ensureCatalogSchema).then(ensureBranchesSchema).then(ensureClientNotesSchema).then(ensureAdminPermissionsSchema).then(ensureAdminHiddenClientsSchema).then(ensureFinanceSchema).then(ensureAdminClientGroupsSchema).then(ensureVisitsSchema).then(ensureTenantActivitySchema).then(ensureEmailUsageSchema).then(ensureWebhookRetriesSchema).then(ensureAdminLogsSchema).then(ensureTenantIntegritySchema).then(ensurePlanPrices).then(ensureGrantsSchema).then(ensureFaqSchema).then(ensureCustomerLogosSchema).then(ensureBlogSchema).then(ensureSolutionSchema).then(ensureLegalSchema).then(ensureSeoSchema).catch((error) => {
    schemaPromise = null;
    throw error;
  });
  await schemaPromise;
}

function isProductionRuntime() {
  return process.env.NODE_ENV === "production";
}

async function seedDatabase() {
  await ensureSchema();
  await prisma.$transaction(async (tx) => {
    // Keep only the plan catalog bootstrap in production. Demo tenant rows
    // must not reappear after a production-data reset or on a cold start.
    const existingPlanCount = await tx.plan.count();
    if (existingPlanCount === 0) {
      const nowLabel = "اليوم";
      const defaultPlans = [
        { id: "plan-starter", name: "باقة البداية", monthlyPrice: 249, employeeLimit: 1, sortOrder: 1 },
        { id: "plan-growth", name: "باقة النمو", monthlyPrice: 499, employeeLimit: 3, sortOrder: 2 },
        { id: "plan-business", name: "باقة الأعمال", monthlyPrice: 999, employeeLimit: 10, sortOrder: 3 }
      ];
      for (const plan of defaultPlans) {
        await tx.plan.create({
          data: { ...plan, active: 1, createdAt: nowLabel, updatedAt: nowLabel }
        });
      }
    }

    // Use a function boundary so the build-time TypeScript checker does not
    // narrow NODE_ENV for the legacy local/demo seed branches below.
    if (isProductionRuntime()) return;

    // tenant-demo gets a default email integration only if it has none.
    // This used to upsert a fixed `primary-email` row, which re-created a
    // second tenant-demo row whenever `primary-email` had been removed or
    // re-assigned - and, once email_integrations.tenant_id is unique, made
    // this whole seed transaction (and every request awaiting it) fail.
    const existingDemoEmail = await tx.emailIntegration.findFirst({ where: { tenantId: "tenant-demo" }, select: { id: true } });
    if (!existingDemoEmail) {
      await tx.emailIntegration.create({
        data: {
          id: emailIntegrationId("tenant-demo"),
          tenantId: "tenant-demo",
          provider: "gmail",
          status: "not_connected",
          webhookSecret: maybeEncryptGeneratedSecret(process.env.EMAIL_WEBHOOK_SECRET || randomUUID()),
          updatedAt: new Date().toISOString()
        }
      });
    }
    await tx.integrationSetting.upsert({
      where: { id: "meta-whatsapp" },
      update: {},
      create: {
        id: "meta-whatsapp",
        tenantId: "tenant-demo",
        provider: "whatsapp_cloud",
        status: "pending",
        businessName: "",
        wabaName: "",
        phoneNumber: "",
        phoneNumberId: "",
        wabaId: "",
        appId: defaultMetaAppId,
        configId: "",
        verifyToken: randomUUID(),
        accessToken: "",
        webhookUrl: "/api/meta/webhook",
        updatedAt: "اليوم"
      }
    });
    await tx.integrationSetting.upsert({
      where: { id: "meta-instagram" },
      update: {},
      create: {
        id: "meta-instagram",
        tenantId: "tenant-demo",
        provider: "instagram",
        status: "pending",
        businessName: "",
        wabaName: "",
        phoneNumber: "",
        phoneNumberId: "",
        wabaId: "",
        appId: defaultMetaAppId,
        configId: "",
        verifyToken: randomUUID(),
        accessToken: "",
        webhookUrl: "/api/meta/webhook",
        updatedAt: "اليوم"
      }
    });
    await tx.integrationSetting.upsert({
      where: { id: "meta-facebook" },
      update: {},
      create: {
        id: "meta-facebook",
        tenantId: "tenant-demo",
        provider: "facebook",
        status: "pending",
        businessName: "",
        wabaName: "",
        phoneNumber: "",
        phoneNumberId: "",
        wabaId: "",
        appId: defaultMetaAppId,
        configId: "",
        verifyToken: randomUUID(),
        accessToken: "",
        webhookUrl: "/api/meta/webhook",
        updatedAt: "اليوم"
      }
    });
    await tx.integrationSetting.upsert({
      where: { id: "telegram-bot" },
      update: {},
      create: {
        id: "telegram-bot",
        tenantId: "tenant-demo",
        provider: "telegram",
        status: "pending",
        businessName: "",
        wabaName: "",
        phoneNumber: "",
        phoneNumberId: "",
        wabaId: "",
        appId: "",
        configId: "",
        verifyToken: randomUUID(),
        accessToken: "",
        webhookUrl: "/api/telegram/webhook",
        updatedAt: "اليوم"
      }
    });
    await tx.integrationSetting.upsert({
      where: { id: "x-channel" },
      update: {},
      create: {
        id: "x-channel",
        tenantId: "tenant-demo",
        provider: "x",
        status: "pending",
        businessName: "",
        wabaName: "",
        phoneNumber: "",
        phoneNumberId: "",
        wabaId: "",
        appId: "",
        configId: "",
        verifyToken: randomUUID(),
        accessToken: "",
        webhookUrl: "/api/x/webhook",
        updatedAt: "اليوم"
      }
    });
    await tx.integrationSetting.upsert({
      where: { id: "google-maps" },
      update: {},
      create: {
        id: "google-maps",
        tenantId: "tenant-demo",
        provider: "google_maps",
        status: "pending",
        businessName: "",
        wabaName: "",
        phoneNumber: "",
        phoneNumberId: "",
        wabaId: "",
        appId: defaultGoogleClientId,
        configId: "",
        verifyToken: randomUUID(),
        accessToken: "",
        webhookUrl: "/api/google/reviews/sync",
        updatedAt: "اليوم"
      }
    });
    await tx.integrationSetting.upsert({
      where: { id: "email-channel" },
      update: {},
      create: {
        id: "email-channel",
        tenantId: "tenant-demo",
        provider: "email",
        status: "pending",
        businessName: "",
        wabaName: "",
        phoneNumber: "",
        phoneNumberId: "",
        wabaId: "",
        appId: "",
        configId: "",
        verifyToken: randomUUID(),
        accessToken: "",
        webhookUrl: "/api/email/inbound",
        updatedAt: "اليوم"
      }
    });

    for (const account of process.env.NODE_ENV === "production" ? [] : demoUserAccounts) {
      await tx.userAccount.upsert({
        where: { id: account.id },
        update: { email: account.email, name: account.name, role: account.role, tenantId: account.tenantId },
        create: {
          id: account.id,
          name: account.name,
          email: account.email,
          passwordHash: hashPassword(account.password),
          role: account.role,
          tenantId: account.tenantId,
          createdAt: "اليوم"
        }
      });

      await tx.employee.upsert({
        where: { id: account.employeeId },
        update: {
          name: account.name,
          email: account.email,
          role: account.role,
          status: "متصل",
          permissions: "الكل",
          initial: account.name.slice(0, 1),
          tenantId: account.tenantId
        },
        create: {
          id: account.employeeId,
          name: account.name,
          email: account.email,
          role: account.role,
          status: "متصل",
          permissions: "الكل",
          initial: account.name.slice(0, 1),
          tenantId: account.tenantId
        }
      });
    }

    // Platform admins should be provisioned explicitly. This bootstrap keeps
    // already-admin accounts usable and can create the configured first admin,
    // but it deliberately refuses to promote an existing tenant account based
    // on email alone.
    for (const email of platformAdminEmails) {
      const existingAdminAccount = await tx.userAccount.findUnique({ where: { email } });
      if (existingAdminAccount) {
        // Once the account exists and is already an admin, this bootstrap has
        // nothing left to do. It used to force-reset the password back to
        // SUPER_ADMIN_BOOTSTRAP_PASSWORD (and bump sessionVersion, killing
        // every active session) whenever the admin's real password differed
        // from that env var - which is to say, every time the admin did the
        // normal, expected thing of changing their password. Since seeding
        // re-runs on every cold-started instance, that silently reverted
        // their password and logged them out on a random subsequent request.
        if (existingAdminAccount.isPlatformAdmin !== 1) {
          console.warn(`SUPER_ADMIN_EMAIL/PLATFORM_ADMIN_EMAILS matched an existing non-admin account; not promoting ${email}. Use scripts/create-super-admin.mjs or an admin invite.`);
        }
        continue;
      }

      if (email !== configuredSuperAdminEmail || !configuredSuperAdminPassword) continue;

      await tx.userAccount.create({
        data: {
          id: `user-platform-${createHash("sha256").update(email).digest("hex").slice(0, 10)}`,
          name: email === configuredSuperAdminEmail ? configuredSuperAdminName : email.split("@")[0],
          email,
          passwordHash: email === configuredSuperAdminEmail && configuredSuperAdminPassword
            ? hashPassword(configuredSuperAdminPassword)
            : "",
          role: "مالك الحساب",
          tenantId: "tenant-demo",
          isPlatformAdmin: 1,
          createdAt: "اليوم"
        }
      });
    }

    // Synthetic records used by the browser E2E suite must never be allowed
    // to block production authentication. Some long-lived production
    // databases still contain legacy workspace-scoped rows that can conflict
    // with these fixtures. Keep them opt-in in production and enabled by
    // default for local/test environments.
    const shouldSeedE2EFixtures = process.env.NODE_ENV !== "production" || process.env.E2E_SEED_ENABLED === "1";
    if (shouldSeedE2EFixtures) {
      const businessHoursRule = automationRules.find((rule) => rule.id === "auto-business-hours");
      if (businessHoursRule) {
      await tx.automationRule.upsert({
        where: { id: businessHoursRule.id },
        update: {},
        create: {
          id: businessHoursRule.id,
          tenantId: "tenant-demo",
          name: businessHoursRule.name,
          description: businessHoursRule.description,
          trigger: businessHoursRule.trigger,
          action: businessHoursRule.action,
          target: businessHoursRule.target,
          delayMinutes: businessHoursRule.delayMinutes,
          conditionsJson: JSON.stringify(businessHoursRule.conditions),
          actionsJson: JSON.stringify(businessHoursRule.actions),
          createdAt: businessHoursRule.createdAt,
          enabled: 1
        }
        });
      }

    const welcomeTemplate = templates.find((template) => template.name === "welcome");
    if (welcomeTemplate) {
      await tx.template.upsert({
        where: { name_tenantId: { name: welcomeTemplate.name, tenantId: "tenant-demo" } },
        update: {},
        create: {
          id: "tpl-welcome",
          tenantId: "tenant-demo",
          name: welcomeTemplate.name,
          message: welcomeTemplate.message,
          type: welcomeTemplate.type || "خدمة",
          category: welcomeTemplate.category || "UTILITY",
          language: welcomeTemplate.language || "ar",
          status: welcomeTemplate.status || "معتمد",
          lastUsed: welcomeTemplate.lastUsed || "-"
        }
      });
    }

    await tx.quickReply.upsert({
      where: { id: "qr-audience-welcome" },
      update: {},
      create: {
        id: "qr-audience-welcome",
        tenantId: "tenant-demo",
        shortcut: "/مرحبا-اودينس",
        text: welcomeTemplate?.message || "مرحباً، سعداء بتواصلك معنا.",
        team: "الكل",
        usage: 0
      }
    });

    await tx.tenantPreference.upsert({
      where: { tenantId: "tenant-demo" },
      update: {},
      create: { tenantId: "tenant-demo", leadsPipelineEnabled: 1, updatedAt: new Date().toISOString() }
    });

    const readyCampaignExists = await tx.campaign.findUnique({ where: { id: "camp-e2e-ready" } });
    await tx.campaignBalance.upsert({
      where: { tenantId: "tenant-demo" },
      update: readyCampaignExists ? {} : { balance: 10, updatedAt: new Date().toISOString() },
      create: { tenantId: "tenant-demo", balance: 10, updatedAt: new Date().toISOString() }
    });

    await tx.campaign.upsert({
      where: { id: "camp-e2e-ready" },
      update: {},
      create: {
        id: "camp-e2e-ready",
        tenantId: "tenant-demo",
        name: "حملة واتساب جاهزة للإرسال",
        channel: "whatsapp",
        templateName: "welcome",
        language: "ar",
        scheduledAt: "2099-01-01T09:00:00.000Z",
        sent: 0,
        total: 1,
        progress: "0%",
        status: "مجدولة",
        updatedAt: "اليوم"
      }
    });
      await tx.campaignRecipient.upsert({
      where: { id: "cr-camp-e2e-ready-demo" },
      update: {},
      create: {
        id: "cr-camp-e2e-ready-demo",
        campaignId: "camp-e2e-ready",
        tenantId: "tenant-demo",
        phone: "966500000001",
        name: "عميل تجريبي",
        status: "قيد الإرسال",
        createdAt: new Date().toISOString()
      }
      });
    }

  }, { timeout: 20000, maxWait: 10000 });
}

async function ensureSeeded() {
  // If seeding fails, seedPromise must not stay set to the rejected promise -
  // `??=` only re-runs seedDatabase() when seedPromise is null/undefined, so a
  // single transient failure (e.g. a cold-start DB timeout) would otherwise
  // permanently break every request this server instance ever handles again,
  // since it keeps awaiting and re-throwing that same cached rejection.
  seedPromise ??= seedDatabase().catch((error) => {
    seedPromise = null;
    throw error;
  });
  await seedPromise;
}

function parseAutomationConditions(value: string): AutomationRule["conditions"] {
  try {
    const parsed = JSON.parse(value || "[]");
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((condition) => condition && typeof condition === "object")
      .map((condition) => ({
        field: typeof condition.field === "string" ? condition.field : "الرسالة تحتوي على",
        operator: typeof condition.operator === "string" ? condition.operator : "يساوي",
        value: typeof condition.value === "string" ? condition.value : ""
      }));
  } catch {
    return [];
  }
}

function parseAutomationActions(value: string): AutomationRule["actions"] {
  try {
    const parsed = JSON.parse(value || "[]");
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((action) => action && typeof action === "object")
      .map((action) => ({
        type: typeof action.type === "string" ? action.type : "فتح المحادثة",
        target: typeof action.target === "string" ? action.target : "لا يحتاج اختيار",
        ...(typeof action.caption === "string" && action.caption ? { caption: action.caption } : {}),
        ...(typeof action.mediaName === "string" && action.mediaName ? { mediaName: action.mediaName } : {})
      }));
  } catch {
    return [];
  }
}

export async function getCustomers(tenantId = "tenant-demo"): Promise<Customer[]> {
  await ensureSeeded();
  const customers = await prisma.customer.findMany({
    where: { tenantId, ...notLinkedinCustomer },
    include: {
      conversations: {
        orderBy: {
          lastActivityAt: "desc"
        },
        include: {
          tags: true
        }
      }
    }
  });

  return customers.map((customer) => {
    const channels = customer.id.startsWith("ig-")
      ? ["instagram" as const]
      : customer.id.startsWith("fb-")
        ? ["facebook" as const]
      : customer.id.startsWith("tg-")
        ? ["telegram" as const]
        : customer.id.startsWith("x-")
          ? ["x" as const]
          : customer.id.startsWith("gm-")
            ? ["google_maps" as const]
          : customer.id.startsWith("email-")
            ? ["email" as const]
          : customer.conversations.length
            ? Array.from(new Set(customer.conversations.map((conversation) => conversation.channel as Customer["channels"][number])))
            : ["whatsapp" as const];

    return {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      initial: customer.initial,
      channels,
      tags: Array.from(new Set(customer.conversations.flatMap((conversation) => conversation.tags.map((tag) => tag.tagName)))),
      attrPageId: customer.attrPageId || undefined,
      attrLinkId: customer.attrLinkId || undefined,
      attrButtonId: customer.attrButtonId || undefined,
      attrReferrer: customer.attrReferrer || undefined,
      attrUtmSource: customer.attrUtmSource || undefined,
      attrUtmMedium: customer.attrUtmMedium || undefined,
      attrUtmCampaign: customer.attrUtmCampaign || undefined,
      attrUtmContent: customer.attrUtmContent || undefined
    };
  });
}

/** The latest messages of each conversation (see RECENT_MESSAGES), oldest first, without attachment bodies. */
async function recentMessages(tenantId: string, assignees: string[] | undefined, ids: string[] | undefined) {
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  return prisma.$queryRaw<MessageRow[]>`
    SELECT id, conversation_id AS "conversationId", direction, text, time, created_at AS "createdAt", author,
           attachment_type AS "attachmentType", '' AS "attachmentUrl", attachment_name AS "attachmentName", attachment_mime AS "attachmentMime", meta_media_id AS "metaMediaId",
           source_type AS "sourceType", source_id AS "sourceId", source_url AS "sourceUrl", source_label AS "sourceLabel",
           reply_to_message_id AS "replyToMessageId", reply_to_text AS "replyToText", reply_to_author AS "replyToAuthor",
           delivery_status AS "deliveryStatus", delivery_error AS "deliveryError", transcript
    FROM (
      SELECT m.*, ROW_NUMBER() OVER (PARTITION BY m.conversation_id ORDER BY m.created_at DESC, m.id DESC) AS newest_rank
      FROM messages m
      INNER JOIN conversations c ON c.id = m.conversation_id
      WHERE c.tenant_id = ${tenantId}
        ${assignees ? Prisma.sql`AND c.assignee IN (${Prisma.join(assignees)})` : Prisma.empty}
        ${ids ? Prisma.sql`AND c.id IN (${Prisma.join(ids)})` : Prisma.empty}
    ) ranked
    WHERE newest_rank <= ${RECENT_MESSAGES} OR created_at >= ${dayAgo}
    ORDER BY created_at ASC, id ASC`;
}

/** Where each conversation's customer came from: its ad, and whether it began as a lead form. */
async function conversationOrigins(tenantId: string) {
  // The ad behind each lead (captured from click-to-WhatsApp referrals and lead forms), for the leads page filters.
  // The table is created on first use, so a workspace that never had one simply has no sources.
  const adSources = new Map<string, { platform: string; headline: string; matchedBy: string }>();
  try {
    const rows = await prisma.$queryRaw<Array<{ conversation_id: string; platform: string; headline: string; matched_by: string }>>`SELECT conversation_id, platform, headline, matched_by FROM conversation_ad_source WHERE tenant_id = ${tenantId}`;
    for (const row of rows) adSources.set(row.conversation_id, { platform: row.platform, headline: row.headline, matchedBy: row.matched_by });
  } catch {
    // no ad sources yet
  }
  // Conversations that began as a lead-form submission (a record in the leads table), whatever their ad source says.
  const formConversationIds = new Set<string>();
  try {
    const leadRows = await prisma.lead.findMany({ where: { tenantId, conversationId: { not: "" } }, select: { conversationId: true } });
    for (const row of leadRows) formConversationIds.add(row.conversationId);
  } catch {
    // no leads yet
  }
  return { adSources, formConversationIds };
}

/**
 * For each visible conversation, in the inbox's order, a mark that moves when anything getConversations returns for it is
 * written (lib/built-inbox.ts rebuilds only those). "" means it cannot be told and must always be rebuilt.
 * shortcut: message texts are only measured, so an edit that keeps their total length waits for the next whole rebuild.
 */
export async function getConversationMarks(tenantId: string, assigneeName?: string | string[]): Promise<Map<string, string>> {
  await ensureSeeded();
  const assignees = assigneeName ? [assigneeName].flat() : undefined;
  const [rows, messages, { adSources, formConversationIds }] = await Promise.all([
    prisma.conversation.findMany({
      where: { tenantId, ...(assignees ? { assignee: { in: assignees } } : {}) },
      orderBy: { lastActivityAt: "desc" },
      include: { customer: true, tags: true }
    }),
    prisma.$queryRaw<Array<{ id: string; mark: string }>>`
      SELECT m.conversation_id AS id,
             m.delivery_status || ':' || MAX(m.created_at) || ':' || CAST(COUNT(*) AS TEXT) || ':' || CAST(SUM(LENGTH(m.text)) AS TEXT)
               || ':' || CAST(SUM(LENGTH(m.transcript)) AS TEXT) || ':' || CAST(SUM(LENGTH(m.delivery_error)) AS TEXT) || ':' || CAST(SUM(LENGTH(m.reply_to_text)) AS TEXT)
               || ':' || CAST(SUM(CASE WHEN m.attachment_type <> '' AND m.attachment_url <> '' THEN 1 ELSE 0 END) AS TEXT) AS mark
      FROM messages m
      INNER JOIN conversations c ON c.id = m.conversation_id
      WHERE c.tenant_id = ${tenantId} ${assignees ? Prisma.sql`AND c.assignee IN (${Prisma.join(assignees)})` : Prisma.empty}
      GROUP BY m.conversation_id, m.delivery_status`,
    conversationOrigins(tenantId)
  ]);
  const messageMarks = new Map<string, string[]>();
  for (const { id, mark } of messages) {
    const marks = messageMarks.get(id);
    if (marks) marks.push(mark);
    else messageMarks.set(id, [mark]);
  }
  const xHandles = rows.some((row) => row.channel === "x") ? await getXHandles(tenantId) : new Map<string, string>();
  return new Map(rows.map((row) => [
    row.id,
    // A LinkedIn commenter's real name lives in memory only (lib/linkedin-names.ts), so the database cannot tell when it changes.
    row.channel === "linkedin" ? "" : createHash("sha1").update(JSON.stringify([
      row, messageMarks.get(row.id)?.sort(), adSources.get(row.id), formConversationIds.has(row.id), row.channel === "x" ? xHandles.get(row.customer.phone) : ""
    ])).digest("base64url")
  ]));
}

/** `recent`: only each conversation's latest messages, for the inbox. `id`: that conversation (or those) alone. */
export async function getConversations(tenantId = "tenant-demo", assigneeName?: string | string[], { recent = false, id }: { recent?: boolean; id?: string | string[] } = {}): Promise<Conversation[]> {
  await ensureSeeded();
  const ids = id === undefined ? undefined : [id].flat();
  const assigneeFilter = Array.isArray(assigneeName) ? { in: assigneeName } : assigneeName;
  const where = { tenantId, ...(assigneeFilter ? { assignee: assigneeFilter } : {}), ...(ids ? { id: { in: ids } } : {}) };
  const rows = await prisma.conversation.findMany({
    where,
    orderBy: {
      lastActivityAt: "desc"
    },
    include: {
      customer: true,
      // Without an explicit orderBy, Prisma doesn't guarantee chronological
      // order - it tends to reflect insertion order instead. That's usually
      // harmless for real-time webhook channels, but X mixes real-time
      // webhook events with periodic mention/DM polling that can insert an
      // older tweet after a newer message already exists, which surfaced as
      // messages rendering out of time order in the thread.
      // The body of an inline attachment (a base64 data: URL, often megabytes per photo or voice note) is never
      // read here: the list only carries a short path to it (messageAttachmentPath), so loading it from the
      // database on every inbox build moved hundreds of megabytes to send a couple. Its kind comes from
      // attachmentKinds below instead.
      messages: { orderBy: { createdAt: "asc" }, omit: { attachmentUrl: true }, take: recent ? 0 : undefined },
      tags: true
    }
  });
  let conversations = rows;
  // When each side first and last wrote: with `recent` that can be older than the messages loaded.
  const edges = new Map<string, { first: string; lastInbound: string }>();
  if (recent && rows.length) {
    const [latest, groups] = await Promise.all([
      recentMessages(tenantId, assigneeName ? [assigneeName].flat() : undefined, ids),
      prisma.message.groupBy({ by: ["conversationId", "direction"], where: { conversation: where, createdAt: { not: "" } }, _min: { createdAt: true }, _max: { createdAt: true } })
    ]);
    conversations = rows.map((row) => ({ ...row, messages: [] }));
    const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]));
    for (const message of latest) byId.get(message.conversationId)?.messages.push(message);
    for (const group of groups) {
      const edge = edges.get(group.conversationId) ?? { first: "", lastInbound: "" };
      const first = group._min.createdAt ?? "";
      if (first && (!edge.first || first < edge.first)) edge.first = first;
      if (group.direction === "in") edge.lastInbound = group._max.createdAt ?? "";
      edges.set(group.conversationId, edge);
    }
  }

  // For every message with an attachment: "" (no address), "inline" (a data: URL, served from its own path) or
  // the plain address. One light query - an inline body is reduced to the word "inline" inside the database.
  const attachmentKinds = new Map<string, string>();
  if (conversations.some((conversation) => conversation.messages.some((message) => message.attachmentType))) {
    const rows = await prisma.$queryRaw<Array<{ id: string; kind: string }>>`
      SELECT m.id AS id,
             CASE WHEN m.attachment_url = '' THEN '' WHEN m.attachment_url LIKE 'data:%' THEN 'inline' ELSE m.attachment_url END AS kind
      FROM messages m
      INNER JOIN conversations c ON c.id = m.conversation_id
      WHERE c.tenant_id = ${tenantId} AND m.attachment_type <> '' ${ids ? Prisma.sql`AND c.id IN (${Prisma.join(ids)})` : Prisma.empty}`;
    for (const row of rows) attachmentKinds.set(row.id, row.kind);
  }

  const now = Date.now();
  const dayInMs = 24 * 60 * 60 * 1000;

  const { adSources, formConversationIds } = await conversationOrigins(tenantId);

  // X customers: their @handle, shown under the display name.
  const xHandles = conversations.some((conversation) => conversation.channel === "x") ? await getXHandles(tenantId) : new Map<string, string>();

  return conversations.map((conversation) => {
    const messages = conversation.messages.map<Message>((message) => ({
      id: message.id,
      direction: message.direction as Message["direction"],
      // An email stored before the body cleaner existed may still carry its CSS / entities: clean it on the way out.
      text: conversation.channel === "email" && message.direction === "in" ? emailBodyToText(message.text) || message.text : message.text,
      time: message.time,
      createdAt: message.createdAt || undefined,
      author: message.author || undefined,
      attachment: message.attachmentType && attachmentKinds.get(message.id) ? {
        type: message.attachmentType as NonNullable<Message["attachment"]>["type"],
        // Inline base64 media is served from its own URL instead of riding along with every refresh.
        url: attachmentKinds.get(message.id) === "inline" ? messageAttachmentPath(conversation.id, message.id) : attachmentKinds.get(message.id) as string,
        name: message.attachmentName || message.text,
        mimeType: message.attachmentMime || undefined
      } : undefined,
      source: message.sourceType || message.sourceId || message.sourceUrl || message.sourceLabel ? {
        type: message.sourceType || "post",
        id: message.sourceId || undefined,
        url: message.sourceUrl || undefined,
        label: message.sourceLabel || undefined
      } : undefined,
      replyTo: message.replyToMessageId || message.replyToText || message.replyToAuthor ? {
        messageId: message.replyToMessageId || undefined,
        text: message.replyToText || undefined,
        author: message.replyToAuthor || undefined
      } : undefined,
      deliveryStatus: (message.deliveryStatus || undefined) as Message["deliveryStatus"],
      deliveryError: message.deliveryError || undefined,
      transcript: message.transcript || undefined
    }));
    const lastCustomerMessage = conversation.messages
      .filter((message) => message.direction === "in" && message.createdAt)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
    const edge = edges.get(conversation.id);
    const lastCustomerMessageAt = Date.parse(edge?.lastInbound || lastCustomerMessage?.createdAt || "");
    const isWhatsAppWindowExpired =
      (conversation.channel || "whatsapp") === "whatsapp" &&
      (Number.isNaN(lastCustomerMessageAt)
        ? Boolean(conversation.windowExpired)
        : now - lastCustomerMessageAt >= dayInMs);
    // Excludes "note" rows (escalation/assignment system messages) - a note
    // is appended right after escalating/assigning, so without this filter
    // it would instantly become messages.at(-1) and both freeze the list's
    // displayed time at the note's timestamp and misreport the escalation
    // check below the moment either happens.
    const lastRealMessage = [...messages].reverse().find((message) => message.direction === "in" || message.direction === "out");
    const marker = conversation.escalatedForMessageId;
    // The message that raised the alert is older than the ones loaded, and no one has replied in all of these.
    const escalatedEarlier = recent && conversation.messages.length >= RECENT_MESSAGES && !marker.startsWith(dismissedMarker(""))
      && !conversation.messages.some((message) => message.id === marker) && lastTeamReplyIndex(conversation.messages) === -1 && stillAwaitsReply(conversation.messages);

    return {
      id: conversation.id,
      customerId: conversation.customerId,
      channel: (conversation.channel || "whatsapp") as Conversation["channel"],
      customer: conversation.customer.name,
      phone: conversation.customer.phone,
      handle: conversation.channel === "x" ? xHandles.get(conversation.customer.phone) : undefined,
      initial: conversation.customer.initial,
      lastMessage: conversation.lastMessage,
      status: conversation.status as Conversation["status"],
      assignee: conversation.assignee,
      unread: conversation.unread || undefined,
      windowExpired: isWhatsAppWindowExpired || undefined,
      lastActivityAt: conversation.lastActivityAt || undefined,
      firstMessageTime: messages[0]?.time,
      lastMessageTime: lastRealMessage?.time ?? messages.at(-1)?.time,
      firstMessageAt: edge?.first || messages.find((message) => message.createdAt)?.createdAt,
      lastMessageAt: lastRealMessage?.createdAt || conversation.lastActivityAt || undefined,
      lastMessageDirection: lastRealMessage?.direction as Conversation["lastMessageDirection"],
      tags: conversation.tags.map((tag) => tag.tagName),
      messages,
      rating: conversation.rating || undefined,
      ratingEmployee: conversation.ratingEmployee || undefined,
      pipelineStage: (conversation.pipelineStage || "جديد") as Conversation["pipelineStage"],
      dealValue: conversation.dealValue || undefined,
      attrPageId: conversation.attrPageId || undefined,
      attrLinkId: conversation.attrLinkId || undefined,
      attrButtonId: conversation.attrButtonId || undefined,
      attrReferrer: conversation.attrReferrer || undefined,
      attrUtmSource: conversation.attrUtmSource || undefined,
      attrUtmMedium: conversation.attrUtmMedium || undefined,
      attrUtmCampaign: conversation.attrUtmCampaign || undefined,
      attrUtmContent: conversation.attrUtmContent || undefined,
      adPlatform: (adSources.get(conversation.id)?.platform || undefined) as Conversation["adPlatform"],
      adHeadline: adSources.get(conversation.id)?.headline || undefined,
      leadKind: (formConversationIds.has(conversation.id) || adSources.get(conversation.id)?.matchedBy === "lead_form" ? "form" : "contact") as Conversation["leadKind"],
      // Stays escalated (closed or not) until a person replies or removes it, even when the customer writes again in the
      // meantime. The closing-message check also takes out conversations escalated before "ok, thanks" stopped counting.
      isEscalated: (Boolean(marker) && (isStillEscalated(conversation.messages, marker) || escalatedEarlier)) || undefined
    };
  });
}

export async function getEmployees(tenantId = "tenant-demo"): Promise<Employee[]> {
  await ensureSeeded();
  const [rows, accounts] = await Promise.all([
    prisma.employee.findMany({ where: { tenantId, status: { not: "مُزال" } } }),
    prisma.userAccount.findMany({
      where: { tenantId },
      select: { email: true, passwordHash: true, disabled: true, lastLoginAt: true, lastLoginIp: true }
    })
  ]);
  const accountsByEmail = new Map(accounts.map((account) => [account.email.toLowerCase(), account]));

  return rows.map((employee) => {
    const account = accountsByEmail.get(employee.email.toLowerCase());
    return {
      id: employee.id,
      name: employee.name,
      role: employee.role as Employee["role"],
      status: employee.status as Employee["status"],
      permissions: employee.permissions,
      email: employee.email,
      initial: employee.initial,
      hasAccount: Boolean(account),
      pendingActivation: Boolean(account && !account.passwordHash),
      disabled: Boolean(account?.disabled),
      lastLoginAt: account?.lastLoginAt || "",
      lastLoginIp: account?.lastLoginIp || ""
    };
  });
}

export async function getTeams(tenantId = "tenant-demo"): Promise<Team[]> {
  await ensureSeeded();
  const rows = await prisma.team.findMany({
    where: { tenantId },
    include: {
      members: true
    }
  });

  return rows.map((team) => ({
    id: team.id,
    name: team.name,
    lead: team.lead,
    leads: teamLeadNames(team),
    memberIds: team.members.map((member) => member.employeeId),
    routing: team.routing as Team["routing"]
  }));
}

export async function getTags(tenantId = "tenant-demo"): Promise<Tag[]> {
  await ensureSeeded();
  return prisma.tag.findMany({ where: { tenantId } });
}

export async function getTemplates(tenantId?: string): Promise<MessageTemplate[]> {
  await ensureSeeded();
  const rows = await prisma.template.findMany({ where: tenantId ? { tenantId } : undefined });

  return rows.map((template) => ({
    name: template.name,
    message: template.message,
    type: template.type as MessageTemplate["type"],
    category: template.category as MessageTemplate["category"],
    language: template.language,
    status: template.status as MessageTemplate["status"],
    headerType: template.headerType as MessageTemplate["headerType"],
    headerText: template.headerText,
    headerMedia: template.headerMedia,
    // Not the raw file (would bloat the templates list payload) - just
    // whether a reusable copy is saved, so the campaign form knows whether
    // an upload is required before this template can be used.
    hasHeaderMediaSaved: Boolean(template.headerMediaDataUrl),
    // The saved copy's public address (the same one Meta fetches when a message is sent), so the editor and the
    // list can show the real image instead of a placeholder.
    headerMediaUrl: template.headerMediaDataUrl && template.mediaToken ? `/api/whatsapp/template-media/${template.mediaToken}` : "",
    footer: template.footer,
    buttonType: template.buttonType as MessageTemplate["buttonType"],
    buttonText: template.buttonText,
    buttonPhone: template.buttonPhone,
    buttonUrl: template.buttonUrl,
    metaId: template.metaId,
    syncedAt: template.syncedAt,
    lastUsed: template.lastUsed
  }));
}

const automaticQuickReplyPrefix = "qr-auto-";
const quickReplyStopWords = new Set([
  "الى", "إلى", "على", "عن", "في", "من", "مع", "هذا", "هذه", "ذلك", "تم", "لك", "لنا", "هو", "هي", "ان", "أن", "او", "أو", "the", "and", "for", "with", "your", "you", "our", "this", "that", "are", "was"
]);

function normalizeQuickReplyText(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

function isSafeAutomaticReply(value: string) {
  const text = value.trim();
  if (text.length < 12 || text.length > 500) return false;
  if (/https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(text)) return false;
  if (/\d{5,}|(?:\+?\d[\s-]*){8,}/.test(text)) return false;
  return /[\p{L}]/u.test(text);
}

function automaticShortcut(text: string, hash: string) {
  const words = text.toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]+/gu) || [];
  const useful = words.filter((word) => word.length > 2 && !quickReplyStopWords.has(word) && !/^\d+$/.test(word));
  const base = (useful.slice(0, 2).join("-") || `رد-${hash.slice(0, 4)}`).slice(0, 28);
  return `/${base}`;
}

export async function syncAutomaticQuickReplies(tenantId: string) {
  await ensureSeeded();
  const [messages, existing] = await Promise.all([
    prisma.message.findMany({
      where: { direction: "out", conversation: { tenantId } },
      orderBy: { createdAt: "desc" },
      take: 1000,
      select: { text: true }
    }),
    prisma.quickReply.findMany({ where: { tenantId }, select: { text: true, shortcut: true } })
  ]);
  const existingTexts = existing.map((reply) => reply.text.trim());
  const shortcuts = new Set(existing.map((reply) => reply.shortcut.toLocaleLowerCase("en-US")));

  // First pass: exact-normalized-text dedup keeps the candidate set small
  // (typically far fewer than the 1000 scanned messages) before the more
  // expensive pairwise similarity clustering below.
  const groups = new Map<string, { text: string; count: number }>();
  for (const message of messages) {
    if (!isSafeAutomaticReply(message.text)) continue;
    const normalized = normalizeQuickReplyText(message.text);
    const current = groups.get(normalized);
    if (current) current.count += 1;
    else groups.set(normalized, { text: message.text.trim(), count: 1 });
  }

  // Second pass: cluster distinct groups by similarity so differently-worded
  // phrasings of the same reply (not just literal repeats) count together.
  // Each cluster's representative text is its highest-count member (ties
  // keep whichever was seen first), tracked separately from the running
  // total so a later, smaller group can never overwrite a bigger one.
  const clusters: Array<{ text: string; count: number; topCount: number }> = [];
  for (const group of groups.values()) {
    const matchingCluster = clusters.find((cluster) => textSimilarity(cluster.text, group.text) >= SIMILARITY_CLUSTER_THRESHOLD);
    if (matchingCluster) {
      matchingCluster.count += group.count;
      if (group.count > matchingCluster.topCount) {
        matchingCluster.text = group.text;
        matchingCluster.topCount = group.count;
      }
    } else {
      clusters.push({ text: group.text, count: group.count, topCount: group.count });
    }
  }

  const candidates = clusters
    .filter((cluster) => cluster.count >= 3)
    .filter((cluster) => !existingTexts.some((text) => textSimilarity(text, cluster.text) >= SIMILARITY_CLUSTER_THRESHOLD))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);
  for (const item of candidates) {
    const normalized = normalizeQuickReplyText(item.text);
    const hash = createHash("sha256").update(`${tenantId}:${normalized}`).digest("hex").slice(0, 14);
    let shortcut = automaticShortcut(item.text, hash);
    if (shortcuts.has(shortcut.toLocaleLowerCase("en-US"))) shortcut = `${shortcut}-${hash.slice(0, 4)}`;
    shortcuts.add(shortcut.toLocaleLowerCase("en-US"));
    await prisma.quickReply.upsert({
      where: { id: `${automaticQuickReplyPrefix}${hash}` },
      update: {},
      create: { id: `${automaticQuickReplyPrefix}${hash}`, tenantId, shortcut, text: item.text, team: "", usage: item.count }
    });
  }
}

export async function getQuickReplies(tenantId = "tenant-demo"): Promise<QuickReply[]> {
  await ensureSeeded();
  const rows = await prisma.quickReply.findMany({ where: { tenantId, usage: { gte: 0 } }, orderBy: { usage: "desc" } });
  return rows.map((reply) => ({ ...reply, autoGenerated: reply.id.startsWith(automaticQuickReplyPrefix) }));
}

export async function getAutomationRules(tenantId = "tenant-demo"): Promise<AutomationRule[]> {
  await ensureSeeded();
  const rows = await prisma.automationRule.findMany({ where: { tenantId } });

  return rows.map((rule) => ({
    id: rule.id,
    name: rule.name,
    description: rule.description,
    trigger: rule.trigger,
    action: rule.action,
    target: rule.target,
    delayMinutes: rule.delayMinutes,
    conditions: parseAutomationConditions(rule.conditionsJson),
    actions: parseAutomationActions(rule.actionsJson),
    createdAt: rule.createdAt,
    enabled: Boolean(rule.enabled)
  }));
}

export async function getCampaigns(tenantId = "tenant-demo"): Promise<Campaign[]> {
  await ensureSeeded();
  const rows = await prisma.campaign.findMany({ where: { tenantId } });
  const statsByCampaign = await loadCampaignStats(tenantId, rows);

  return rows.map((campaign) => {
    const real = statsByCampaign.get(campaign.id);
    return {
      id: campaign.id,
      name: campaign.name,
      // The recipient rows are the truth; the stored counters are only a fallback.
      sent: real?.stats.sent ?? campaign.sent,
      total: real?.stats.total ?? campaign.total,
      progress: real ? `${real.stats.sendRate}%` : campaign.progress,
      status: campaign.status as Campaign["status"],
      updatedAt: campaign.updatedAt,
      hasHeaderMedia: Boolean(campaign.headerMediaDataUrl),
      recurrenceId: campaign.recurrenceId || undefined,
      stats: real?.stats,
      cost: real?.cost,
      channel: campaign.channel || "whatsapp",
      templateName: campaign.templateName,
      scheduledAt: campaign.scheduledAt || undefined,
      sentAt: real?.firstSentAt || undefined,
      description: campaign.description || undefined,
      tags: campaign.tags ? campaign.tags.split(",").map((tag) => tag.trim()).filter(Boolean) : undefined
    };
  });
}

export async function getWorkSchedules(tenantId = "tenant-demo"): Promise<WorkSchedule[]> {
  await ensureSeeded();
  const rows = await prisma.workSchedule.findMany({ where: { tenantId } });

  return rows.map((schedule) => ({
    id: schedule.id,
    team: schedule.team,
    days: schedule.days,
    start: schedule.start,
    end: schedule.end,
    status: schedule.status as WorkSchedule["status"],
    holidays: schedule.holidays as WorkSchedule["holidays"]
  }));
}

export type IntegrationChannel = "whatsapp" | "instagram" | "facebook" | "telegram" | "x" | "google_maps" | "email" | "website" | "tiktok" | "sms" | "youtube" | "linkedin" | "snapchat" | "meta_leads";

export function getIntegrationBaseId(channel: IntegrationChannel) {
  if (channel === "instagram") return "meta-instagram";
  if (channel === "facebook") return "meta-facebook";
  if (channel === "telegram") return "telegram-bot";
  if (channel === "x") return "x-channel";
  if (channel === "google_maps") return "google-maps";
  if (channel === "email") return "email-channel";
  if (channel === "website") return "website-channel";
  if (channel === "tiktok") return "tiktok-channel";
  if (channel === "sms") return "sms-channel";
  if (channel === "youtube") return "youtube-channel";
  if (channel === "linkedin") return "linkedin-channel";
  if (channel === "snapchat") return "snapchat-channel";
  if (channel === "meta_leads") return "meta-leads";
  return "meta-whatsapp";
}

function getIntegrationProvider(channel: IntegrationChannel) {
  if (channel === "instagram") return "instagram";
  if (channel === "facebook") return "facebook";
  if (channel === "telegram") return "telegram";
  if (channel === "x") return "x";
  if (channel === "google_maps") return "google_maps";
  if (channel === "email") return "email";
  if (channel === "website") return "website";
  if (channel === "tiktok") return "tiktok";
  if (channel === "sms") return "taqnyat";
  if (channel === "youtube") return "youtube";
  if (channel === "linkedin") return "linkedin";
  if (channel === "snapchat") return "snapchat";
  if (channel === "meta_leads") return "meta_leads";
  return "whatsapp_cloud";
}

export function getTenantIntegrationId(channel: IntegrationChannel, tenantId = "tenant-demo") {
  const baseId = getIntegrationBaseId(channel);
  return !tenantId || tenantId === "tenant-demo" ? baseId : `${tenantId}:${baseId}`;
}

/**
 * Creates a tenant's settings row on first use. Several requests can reach
 * this together on a tenant's first visit and each sees "no row"; the primary
 * key lets one create win, and the others must read that row rather than
 * fail the whole request with a 500.
 */
async function createIntegrationSettingIfMissing(tenantId: string, provider: string, args: Parameters<typeof prisma.integrationSetting.create>[0]) {
  try {
    return await prisma.integrationSetting.create(args);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "P2002") {
      const raced = await prisma.integrationSetting.findFirst({ where: { tenantId, provider } });
      if (raced) return raced;
    }
    throw error;
  }
}

export async function getIntegrationSettings(channel: IntegrationChannel = "whatsapp", tenantId = "tenant-demo"): Promise<IntegrationSettings> {
  await ensureSeeded();
  const id = getTenantIntegrationId(channel, tenantId);
  const provider = getIntegrationProvider(channel);
  const existingSettings = await prisma.integrationSetting.findFirst({
    where: { tenantId, provider }
  });
  const settings = existingSettings ?? await createIntegrationSettingIfMissing(tenantId, provider, {
    data: {
      id,
      tenantId,
      provider,
      status: channel === "website" ? "connected" : "pending",
      businessName: "",
      wabaName: "",
      phoneNumber: "",
      phoneNumberId: "",
      wabaId: "",
      appId: channel === "telegram" || channel === "x" || channel === "email" || channel === "website" || channel === "tiktok" || channel === "sms" || channel === "youtube" || channel === "linkedin" || channel === "snapchat" ? "" : channel === "google_maps" ? defaultGoogleClientId : defaultMetaAppId,
      configId: "",
      verifyToken: randomUUID(),
      accessToken: "",
      webhookUrl: channel === "telegram" ? `/api/telegram/webhook${tenantId && tenantId !== "tenant-demo" ? `?tenant=${tenantId}` : ""}` : channel === "x" ? `/api/x/webhook${tenantId && tenantId !== "tenant-demo" ? `?tenant=${tenantId}` : ""}` : channel === "google_maps" ? "/api/google/reviews/sync" : channel === "email" ? "/api/email/inbound" : channel === "website" ? "/api/website/message" : channel === "tiktok" ? `/api/tiktok/webhook${tenantId && tenantId !== "tenant-demo" ? `?tenant=${tenantId}` : ""}` : channel === "sms" ? `/api/sms/webhook${tenantId && tenantId !== "tenant-demo" ? `?tenant=${tenantId}` : ""}` : channel === "youtube" ? "/api/cron/youtube-comments" : channel === "linkedin" ? "/api/cron/linkedin-comments" : channel === "snapchat" ? "/api/cron/snapchat-leads" : "/api/meta/webhook",
      updatedAt: "اليوم"
    }
  });
  const encryptedUpdates: Record<string, string> = {};
  for (const field of integrationSecretFields) {
    if (field === "verifyToken" && settings.provider === "website") continue;
    const value = settings[field];
    if (value && !value.startsWith("enc:v1:") && shouldEncryptIntegrationSecrets()) encryptedUpdates[field] = encryptSecret(value);
  }
  if (Object.keys(encryptedUpdates).length) {
    await prisma.integrationSetting.update({ where: { id: settings.id }, data: encryptedUpdates });
  }
  const whatsappSettings = channel === "instagram" || channel === "facebook"
    ? await prisma.integrationSetting.findFirst({ where: { tenantId, provider: "whatsapp_cloud" } })
    : null;
  const providerMetaSettings = tenantId !== "tenant-demo" && channel !== "telegram" && channel !== "x" && channel !== "google_maps" && channel !== "email" && channel !== "website" && channel !== "tiktok" && channel !== "sms" && channel !== "youtube" && channel !== "linkedin" && channel !== "snapchat"
    ? await prisma.integrationSetting.findFirst({ where: { tenantId: "tenant-demo", provider: "whatsapp_cloud" } })
    : null;
  const fallbackAppId = channel === "google_maps"
    ? settings.appId || defaultGoogleClientId
    : channel === "x" || channel === "email" || channel === "website" || channel === "tiktok" || channel === "sms" || channel === "youtube" || channel === "linkedin" || channel === "snapchat"
    ? settings.appId
    : channel === "instagram" || channel === "facebook"
    ? settings.appId || defaultMetaAppId || whatsappSettings?.appId || providerMetaSettings?.appId || ""
    : settings.appId || defaultMetaAppId || whatsappSettings?.appId || providerMetaSettings?.appId || "";
  const storedConfigId = readStoredSecret(settings.configId);
  const fallbackConfigId = channel === "google_maps"
    ? storedConfigId || defaultGoogleClientSecret
    : channel === "telegram" || channel === "x" || channel === "email" || channel === "website" || channel === "tiktok" || channel === "sms" || channel === "youtube" || channel === "linkedin" || channel === "snapchat"
      ? storedConfigId
      : storedConfigId || defaultMetaConfigId || readStoredSecret(whatsappSettings?.configId) || readStoredSecret(providerMetaSettings?.configId) || "";

  if (!settings.appId && fallbackAppId) {
    await prisma.integrationSetting.update({
      where: { id: settings.id },
      data: { appId: fallbackAppId }
    });
  }
  if (!settings.configId && fallbackConfigId) {
    await prisma.integrationSetting.update({
      where: { id: settings.id },
      data: { configId: maybeEncryptGeneratedSecret(fallbackConfigId) }
    });
  }

  return {
    id: settings.id,
    tenantId: settings.tenantId,
    provider: settings.provider as IntegrationSettings["provider"],
    status: settings.status as IntegrationSettings["status"],
    businessName: settings.businessName,
    wabaName: settings.wabaName,
    phoneNumber: settings.phoneNumber,
    phoneNumberId: settings.phoneNumberId,
    wabaId: settings.wabaId,
    appId: fallbackAppId,
    configId: fallbackConfigId,
    verifyToken: readStoredSecret(settings.verifyToken),
    accessToken: readStoredSecret(settings.accessToken),
    xConsumerKey: settings.xConsumerKey,
    xConsumerSecret: readStoredSecret(settings.xConsumerSecret),
    xBearerToken: readStoredSecret(settings.xBearerToken),
    xAccessToken: readStoredSecret(settings.xAccessToken),
    xAccessTokenSecret: readStoredSecret(settings.xAccessTokenSecret),
    googleAccountId: settings.googleAccountId,
    googleLocationId: settings.googleLocationId,
    googleRefreshToken: readStoredSecret(settings.googleRefreshToken),
    youtubeChannelId: settings.youtubeChannelId,
    youtubeChannelTitle: settings.youtubeChannelTitle,
    youtubeRefreshToken: readStoredSecret(settings.youtubeRefreshToken),
    youtubeTokenExpiresAt: settings.youtubeTokenExpiresAt,
    youtubeCommentsSyncedAt: settings.youtubeCommentsSyncedAt,
    linkedinOrgId: settings.linkedinOrgId,
    linkedinOrgName: settings.linkedinOrgName,
    linkedinRefreshToken: readStoredSecret(settings.linkedinRefreshToken),
    linkedinTokenExpiresAt: settings.linkedinTokenExpiresAt,
    linkedinCommentsSyncedAt: settings.linkedinCommentsSyncedAt,
    leadAdsEnabled: settings.leadAdsEnabled,
    leadWelcomeTemplateName: settings.leadWelcomeTemplateName,
    snapchatAdAccountId: settings.snapchatAdAccountId,
    snapchatOrganizationId: settings.snapchatOrganizationId,
    snapchatOrgName: settings.snapchatOrgName,
    snapchatRefreshToken: readStoredSecret(settings.snapchatRefreshToken),
    snapchatTokenExpiresAt: settings.snapchatTokenExpiresAt,
    snapchatLeadsSyncedAt: settings.snapchatLeadsSyncedAt,
    whatsappPaymentIssueAt: settings.whatsappPaymentIssueAt,
    webhookUrl: settings.webhookUrl,
    updatedAt: settings.updatedAt
  };
}

export async function resolveWebsiteTenantId(siteKey: string): Promise<string | null> {
  if (!siteKey) return null;
  const settings = await prisma.integrationSetting.findFirst({
    where: { provider: "website", verifyToken: siteKey },
    select: { tenantId: true }
  });
  if (!settings) return null;
  return settings.tenantId;
}

export type EmailIntegrationSettings = {
  id: string;
  provider: "webhook" | "gmail";
  status: "connected" | "not_connected" | "pending";
  emailAddress: string;
  senderName: string;
  webhookSecret: string;
  updatedAt: string;
};

export async function getEmailIntegrationSettings(tenantId = "tenant-demo"): Promise<EmailIntegrationSettings> {
  await ensureSeeded();
  const tenantSettings = await findTenantEmailIntegration(tenantId);
  const settings = tenantSettings ?? (tenantId === "tenant-demo"
    ? await prisma.emailIntegration.findFirstOrThrow({ where: { tenantId } })
    : await getOrCreateTenantEmailIntegration(tenantId, {
      id: emailIntegrationId(tenantId),
      tenantId,
      provider: "gmail",
      status: "not_connected",
      senderName: "",
      emailAddress: "",
      webhookSecret: maybeEncryptGeneratedSecret(randomUUID()),
      updatedAt: new Date().toISOString()
    }));
  const encryptedUpdates: { webhookSecret?: string; accessToken?: string; refreshToken?: string } = {};
  if (shouldEncryptIntegrationSecrets()) {
    if (settings.webhookSecret && !settings.webhookSecret.startsWith("enc:v1:")) encryptedUpdates.webhookSecret = encryptSecret(settings.webhookSecret);
    if (settings.accessToken && !settings.accessToken.startsWith("enc:v1:")) encryptedUpdates.accessToken = encryptSecret(settings.accessToken);
    if (settings.refreshToken && !settings.refreshToken.startsWith("enc:v1:")) encryptedUpdates.refreshToken = encryptSecret(settings.refreshToken);
  }
  if (Object.keys(encryptedUpdates).length > 0) {
    await prisma.emailIntegration.update({ where: { id: settings.id }, data: encryptedUpdates });
  }
  return {
    id: settings.id,
    provider: settings.provider as EmailIntegrationSettings["provider"],
    status: settings.status as EmailIntegrationSettings["status"],
    senderName: settings.senderName,
    emailAddress: settings.emailAddress,
    webhookSecret: readStoredSecret(encryptedUpdates.webhookSecret || settings.webhookSecret),
    updatedAt: settings.updatedAt
  };
}

// Note: no caller anywhere in the codebase reaches these two (legacy admin
// panel leftovers) - kept working rather than deleted, and fixed for the
// same unquoted-alias bug as getAdminLogs (see its comment) on the chance
// they're ever wired back up.
export async function getProviderClients(): Promise<ProviderClient[]> {
  await ensureSeeded();
  const rows = await prisma.providerClient.findMany({ orderBy: { createdAt: "desc" } });
  return rows as ProviderClient[];
}

export async function getProviderSubscriptions(): Promise<ProviderSubscription[]> {
  await ensureSeeded();
  const rows = await prisma.providerSubscription.findMany({ orderBy: { renewal: "asc" } });
  return rows as ProviderSubscription[];
}

const ADMIN_LOG_DEFAULT_LIMIT = 200;
const ADMIN_LOG_MAX_LIMIT = 1000;

/**
 * The newest admin log rows first, always bounded. The table grows without
 * limit, so no reader may load all of it: this is called on every admin
 * notification poll. Prisma's typed client maps columns to camelCase itself
 * (a raw query once returned lower-cased keys on PostgreSQL and silently broke
 * the per-client filter).
 */
export async function getRecentAdminLogs(options: { limit?: number; clientId?: string; excludeClientIds?: string[] } = {}): Promise<AdminLog[]> {
  await ensureSeeded();
  const limit = Math.min(ADMIN_LOG_MAX_LIMIT, Math.max(1, Math.floor(options.limit ?? ADMIN_LOG_DEFAULT_LIMIT)));
  const exclude = (options.excludeClientIds ?? []).filter(Boolean);
  const rows = await prisma.adminLog.findMany({
    where: options.clientId
      ? { clientId: options.clientId }
      : exclude.length ? { clientId: { notIn: exclude } } : undefined,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit
  });
  return rows.map(({ createdAt: _createdAt, ...row }) => {
    void _createdAt;
    return row;
  }) as AdminLog[];
}

/** Oldest-first, capped to the newest rows (kept for callers that expect that order). */
export async function getAdminLogs(): Promise<AdminLog[]> {
  return (await getRecentAdminLogs({ limit: ADMIN_LOG_MAX_LIMIT })).reverse();
}

export async function getUserAccountById(id: string): Promise<UserAccount | null> {
  await ensureSeeded();
  // Read on every authenticated request, so shared for a few seconds (lib/short-cache.ts). Disabling an
  // account or bumping its session version takes effect everywhere within that time, and at once on this instance.
  return cachedFor(`user:${id}`, SHORT_CACHE_TTL_MS, () => prisma.userAccount.findUnique({ where: { id } }));
}

export async function verifyUserCredentials(email: string, password: string): Promise<Omit<UserAccount, "passwordHash"> | null> {
  await ensureSeeded();
  const normalizedEmail = email.trim().toLowerCase();
  const user = await prisma.userAccount.findUnique({ where: { email: normalizedEmail } });

  if (!user) {
    return null;
  }
  const verification = verifyPassword(password, user.passwordHash);
  if (!verification.valid) return null;
  if (verification.legacy) {
    // Visibility for the pre-launch audit's F-02 finding: this row was
    // still on the weak unsalted-SHA-256 path until this exact login. If
    // this stops appearing in logs shortly after deploy, every reachable
    // account has migrated; scripts/diagnose-legacy-password-hashes.mjs
    // finds any that haven't logged in to force a reset instead of waiting.
    console.error(`Legacy SHA-256 password hash upgraded to scrypt on login for user ${user.id}`);
  }
  if (verification.needsRehash) {
    await prisma.userAccount.update({
      where: { id: user.id },
      data: { passwordHash: hashPassword(password) }
    });
  }

  // A correct password clears the brute-force counter - a legitimate user
  // who mistyped their password a few times isn't penalized once they get
  // it right. Cheap no-op check to avoid a write on the common all-clear case.
  if (user.failedLoginAttempts > 0 || user.lockedAt) {
    await prisma.userAccount.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedAt: "" }
    });
  }

  const { passwordHash: _passwordHash, ...safeUser } = user;
  void _passwordHash;
  return safeUser;
}

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
// Wrong passwords only pause sign-in for a while: disabling the account let anyone who knew an email lock its
// owner out (and sign them out everywhere) with five guesses.
export const LOGIN_LOCK_MS = 15 * 60 * 1000;
const lockActive = (lockedAt: string) => Boolean(lockedAt) && Date.now() - Date.parse(lockedAt) < LOGIN_LOCK_MS;

/** True while a recent run of wrong passwords pauses sign-in for this email (checked before the password). */
export async function isLoginLocked(email: string): Promise<boolean> {
  const user = await prisma.userAccount.findUnique({ where: { email: email.trim().toLowerCase() }, select: { disabled: true, lockedAt: true } });
  return Boolean(user && !user.disabled && lockActive(user.lockedAt));
}
export const PASSWORD_RESET_NUDGE_ATTEMPT = 3;

/**
 * Brute-force lockout bookkeeping for a wrong-password attempt
 * (app/api/auth/login/route.ts). Returns `attempts: null` for an email with
 * no matching account, so the caller's behavior (and response text) stays
 * identical whether or not the account exists - no new enumeration surface.
 * An already-locked account keeps reporting `locked: true` on every further
 * attempt without incrementing further; an admin-disabled (not self-locked)
 * account reports `locked: false` so the route falls back to the generic
 * wrong-password message, preserving the existing behavior of never
 * revealing an admin-disable via a wrong password.
 */
export async function recordFailedLoginAttempt(email: string): Promise<{ locked: boolean; attempts: number | null }> {
  await ensureSeeded();
  const normalizedEmail = email.trim().toLowerCase();
  const user = await prisma.userAccount.findUnique({
    where: { email: normalizedEmail },
    select: { id: true, disabled: true, lockedAt: true, failedLoginAttempts: true }
  });
  if (!user) return { locked: false, attempts: null };
  if (user.disabled) return { locked: Boolean(user.lockedAt), attempts: null };

  // A pause that has run out starts a fresh count.
  const expired = Boolean(user.lockedAt) && !lockActive(user.lockedAt);
  const attempts = (expired ? 0 : user.failedLoginAttempts) + 1;
  const shouldLock = attempts >= MAX_FAILED_LOGIN_ATTEMPTS;
  await prisma.userAccount.update({
    where: { id: user.id },
    data: {
      failedLoginAttempts: attempts,
      lockedAt: shouldLock ? new Date().toISOString() : expired ? "" : user.lockedAt
    }
  });
  return { locked: shouldLock, attempts };
}

export async function recordUserLogin(userId: string, ip: string) {
  await prisma.userAccount.update({
    where: { id: userId },
    data: { lastLoginAt: new Date().toISOString(), lastLoginIp: ip }
  }).catch(() => {
    // Login already succeeded; losing this bookkeeping write shouldn't block sign-in.
  });
}
