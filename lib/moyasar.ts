/**
 * Moyasar hosted-invoice integration. We never touch card details
 * ourselves - Moyasar hosts the payment page and calls our webhook when
 * the invoice's status changes. Nothing here runs until MOYASAR_SECRET_KEY
 * is set in the environment; until then createMoyasarInvoice throws a
 * clear "not configured" error the API route turns into a friendly message.
 */
import { timingSafeEqual } from "crypto";
import type { PaymentKind } from "./payment-status";

/** Name stamped on every payment request's metadata so gateway records are attributable to this platform. */
export const PAYMENT_PLATFORM_NAME = "Linkly";
export const PAYMENT_PLATFORM_DOMAIN = "linklysa.io";

/** Longest descriptor sent. Card networks truncate merchant text around this length. */
export const STATEMENT_DESCRIPTOR_MAX_LENGTH = 22;

/**
 * Text sent to the card issuer with every card payment, so the charge on
 * the customer's statement reads as Linkly. Without it Moyasar falls back to
 * the merchant account's own default, which is another product's domain.
 *
 * Defaults to the platform name; MOYASAR_STATEMENT_DESCRIPTOR overrides it
 * at runtime (a Cloud Run env var, no rebuild). Only ASCII letters, digits,
 * spaces and hyphens are kept: Moyasar's card form rejects anything outside
 * /^[\w\s\d\-~]{1,64}$/ - dots included - by throwing, which would break
 * checkout, so an unusable value can never reach it.
 */
export function paymentStatementDescriptor() {
  const clean = (value: string) => value
    .replace(/[^A-Za-z0-9 -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, STATEMENT_DESCRIPTOR_MAX_LENGTH)
    .trim();
  return clean(process.env.MOYASAR_STATEMENT_DESCRIPTOR || "") || clean(PAYMENT_PLATFORM_NAME);
}

type CreateInvoiceInput = {
  amount: number; // SAR
  amountHalalas?: number;
  description: string;
  callbackUrl: string;
  successUrl?: string;
  backUrl?: string;
  metadata?: Record<string, string>;
};

type MoyasarInvoice = {
  id: string;
  status: string;
  url: string;
};

/** A single payment attempt attached to a Moyasar invoice (invoice.payments[]). */
export type MoyasarInvoicePayment = {
  id: string;
  status: string;
  amount: number;
  /** Card scheme / wallet - e.g. "creditcard", "applepay", "stcpay"; "mada" arrives via source.company. */
  sourceType: string;
  sourceCompany: string;
  /** Gateway's human-readable outcome, e.g. "APPROVED" or a decline reason. */
  message: string;
  createdAt: string;
};

/** The subset of a Moyasar invoice we act on. Never includes raw card data. */
export type MoyasarInvoiceDetails = {
  id: string;
  status: string;
  /** Halalas. */
  amount: number;
  currency: string;
  metadata: Record<string, string>;
  payments: MoyasarInvoicePayment[];
};

/** What we persist onto our own payment row after the gateway settles. */
export type GatewayPaymentDetails = {
  gateway?: string;
  gatewayStatus?: string;
  gatewayPaymentId?: string;
  paymentMethod?: string;
  failureReason?: string;
  // Only present when the payer opted in to "save my card" and Moyasar's
  // account actually supports tokenization - see chargeSavedCard below.
  // Never store anything else about the card (full number, CVC, etc.).
  cardToken?: string;
  cardLast4?: string;
  cardBrand?: string;
};

function moyasarSecretKey() {
  return process.env.MOYASAR_SECRET_KEY?.trim() || "";
}

function authorizationHeader(secretKey: string) {
  return `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`;
}

export function isMoyasarConfigured() {
  return Boolean(moyasarSecretKey());
}

// Moyasar prefixes test-mode keys with "sk_test_" and live keys with
// "sk_live_". Whether a checkout actually charges real money depends on
// this, not just on whether a key is present - a test key is "configured"
// but still simulates every payment against Moyasar's sandbox.
export function isMoyasarLiveMode() {
  return moyasarSecretKey().startsWith("sk_live_");
}

// Emergency kill switch: chargeSavedCard's merchant-initiated-transaction
// path is unverified against a live Moyasar account (see its docstring) -
// this lets it be turned off instantly via an env var, without a deploy, if
// this merchant account's actual tokenization/MIT behavior turns out to
// differ from what was assumed. Defaults to enabled (no behavior change)
// since the feature is already live; set AUTO_RENEW_DISABLED=1 to kill it.
// Checked server-side in chargeSavedCard and attemptAutoRenewals - the
// "save my card" checkbox itself stays visible either way, but silently
// stops enrolling anyone while this is set.
export function isAutoRenewEnabled() {
  return process.env.AUTO_RENEW_DISABLED?.trim() !== "1";
}

type PaymentMetadataInput = {
  kind: PaymentKind;
  tenantId: string;
  paymentId: string;
  /**
   * "owner" (tenant owner, self-serve), "member" (another tenant employee,
   * e.g. a campaign top-up), "admin" (platform team created the invoice),
   * "system".
   */
  initiatedBy: "owner" | "member" | "admin" | "system";
  companyName?: string;
  planId?: string;
  planName?: string;
  messages?: number;
  gateway?: string;
};

function metadataValue(value: string | number | undefined, maxLength = 120) {
  if (value === undefined || value === null) return "";
  return String(value).trim().slice(0, maxLength);
}

/**
 * Builds the metadata attached to EVERY payment request Linkly creates, on
 * any gateway. The platform name is always present so a payment seen in the
 * Moyasar/Stripe dashboard - or in a bank statement dispute - can be traced
 * back to this product, the tenant, and the exact payment row that staged it.
 * All values are strings (gateway requirement) and bounded in length.
 */
export function buildPaymentMetadata(input: PaymentMetadataInput): Record<string, string> {
  const metadata: Record<string, string> = {
    platform: PAYMENT_PLATFORM_NAME,
    platform_domain: PAYMENT_PLATFORM_DOMAIN,
    product: input.kind === "subscription" ? `${PAYMENT_PLATFORM_NAME} Subscription` : `${PAYMENT_PLATFORM_NAME} Campaign Messages`,
    payment_kind: input.kind,
    payment_id: metadataValue(input.paymentId),
    tenant_id: metadataValue(input.tenantId),
    initiated_by: input.initiatedBy,
    environment: process.env.NODE_ENV === "production" ? "production" : "development"
  };
  if (input.companyName) metadata.company_name = metadataValue(input.companyName, 80);
  if (input.planId) metadata.plan_id = metadataValue(input.planId);
  if (input.planName) metadata.plan_name = metadataValue(input.planName, 80);
  if (input.messages !== undefined) metadata.messages = metadataValue(input.messages);
  if (input.gateway) metadata.gateway = metadataValue(input.gateway);
  return metadata;
}

/** Description shown on the hosted payment page and in the gateway dashboard - always branded. */
export function paymentDescription(kind: PaymentKind, details: { companyName?: string; planName?: string; messages?: number }) {
  if (kind === "subscription") {
    const plan = details.planName ? ` (${details.planName})` : "";
    const company = details.companyName ? ` - ${details.companyName}` : "";
    return `اشتراك ${PAYMENT_PLATFORM_NAME}${company}${plan}`;
  }
  const count = (details.messages ?? 0).toLocaleString("en-US");
  return `شحن ${count} رسالة حملات - ${PAYMENT_PLATFORM_NAME}`;
}

export async function createMoyasarInvoice(input: CreateInvoiceInput): Promise<MoyasarInvoice> {
  const secretKey = moyasarSecretKey();
  if (!secretKey) throw new Error("MOYASAR_NOT_CONFIGURED");

  const response = await fetch("https://api.moyasar.com/v1/invoices", {
    method: "POST",
    headers: {
      Authorization: authorizationHeader(secretKey),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      amount: input.amountHalalas ?? Math.round(input.amount * 100), // Moyasar amounts are in halalas
      currency: "SAR",
      description: input.description,
      callback_url: input.callbackUrl,
      success_url: input.successUrl,
      back_url: input.backUrl,
      // The platform name is non-negotiable on every request, even if a
      // caller builds metadata by hand and forgets it.
      metadata: { platform: PAYMENT_PLATFORM_NAME, ...(input.metadata || {}) }
    })
  });

  const payload = await response.json().catch(() => null) as {
    id?: string;
    status?: string;
    url?: string;
    message?: string;
    errors?: Record<string, string[]>;
  } | null;

  if (!response.ok || !payload?.id || !payload.url) {
    console.error("Moyasar invoice creation failed", payload);
    throw new Error(payload?.message || "MOYASAR_INVOICE_FAILED");
  }

  return { id: payload.id, status: payload.status || "initiated", url: payload.url };
}

type RawMoyasarPayment = {
  id?: string;
  status?: string;
  amount?: number;
  created_at?: string;
  source?: { type?: string; company?: string; message?: string | null };
};

function normalizeInvoicePayment(raw: RawMoyasarPayment): MoyasarInvoicePayment | null {
  if (!raw?.id) return null;
  return {
    id: raw.id,
    status: raw.status || "",
    amount: Number(raw.amount) || 0,
    sourceType: raw.source?.type || "",
    sourceCompany: raw.source?.company || "",
    message: raw.source?.message || "",
    createdAt: raw.created_at || ""
  };
}

/**
 * Fetches an invoice's current status directly from Moyasar rather than
 * trusting whatever a webhook payload claims. Moyasar delivers invoice
 * status changes to callback_url with no secret_token at all (that's only
 * present on the separate, dashboard-configured account-level "Payments
 * Webhooks"), so a webhook body's own `status` field is not something we
 * can authenticate - only a call we make ourselves, with our own secret
 * key, can be trusted. Returns the amount and the attached payment
 * attempts too, so callers can verify the paid amount and record how the
 * customer paid.
 */
export async function fetchMoyasarInvoice(id: string): Promise<MoyasarInvoiceDetails | null> {
  const secretKey = moyasarSecretKey();
  if (!secretKey || !id) return null;

  const response = await fetch(`https://api.moyasar.com/v1/invoices/${encodeURIComponent(id)}`, {
    headers: { Authorization: authorizationHeader(secretKey) }
  });
  if (!response.ok) return null;

  const payload = await response.json().catch(() => null) as {
    id?: string;
    status?: string;
    amount?: number;
    currency?: string;
    metadata?: Record<string, unknown> | null;
    payments?: RawMoyasarPayment[];
  } | null;
  if (!payload?.id || !payload.status) return null;

  const metadata: Record<string, string> = {};
  for (const [key, value] of Object.entries(payload.metadata || {})) {
    if (value !== null && value !== undefined) metadata[key] = String(value);
  }

  return {
    id: payload.id,
    status: payload.status,
    amount: Number(payload.amount) || 0,
    currency: payload.currency || "SAR",
    metadata,
    payments: (payload.payments || []).map(normalizeInvoicePayment).filter((payment): payment is MoyasarInvoicePayment => payment !== null)
  };
}

/**
 * Picks the payment attempt that decided the invoice's fate (the paid one
 * if any, otherwise the most recent) and flattens it into the columns we
 * store on our own payment row.
 */
export function summarizeMoyasarInvoice(invoice: MoyasarInvoiceDetails): GatewayPaymentDetails {
  const decisive = invoice.payments.find((payment) => payment.status === "paid")
    ?? [...invoice.payments].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))[0];
  const failureReason = invoice.status === "paid" ? "" : (decisive?.message || "");
  return {
    gateway: "moyasar",
    gatewayStatus: invoice.status,
    gatewayPaymentId: decisive?.id || "",
    paymentMethod: decisive ? [decisive.sourceType, decisive.sourceCompany].filter(Boolean).join("/") : "",
    failureReason
  };
}

/** The subset of a direct Moyasar Payment object (not an invoice) we act on. */
export type MoyasarPaymentDetails = {
  id: string;
  status: string;
  /** Halalas. */
  amount: number;
  currency: string;
  metadata: Record<string, string>;
  sourceType: string;
  sourceCompany: string;
  message: string;
  /** Present only when save_card was requested and the account supports it. */
  cardToken?: string;
  cardLast4?: string;
};

/** Raw shape shared by every Moyasar Payment API response (fetch or charge). */
type RawMoyasarPaymentPayload = {
  id?: string;
  status?: string;
  amount?: number;
  currency?: string;
  metadata?: Record<string, unknown> | null;
  source?: { type?: string; company?: string; message?: string | null; token?: string; number?: string };
};

/**
 * Parses a raw Moyasar Payment API response into our own MoyasarPaymentDetails
 * shape. Shared by fetchMoyasarPayment and chargeSavedCard so a future change
 * to how a payment payload is read (a new card-brand field, a different
 * source shape) only has to be made once.
 */
function parseMoyasarPaymentPayload(payload: RawMoyasarPaymentPayload | null): MoyasarPaymentDetails | null {
  if (!payload?.id || !payload.status) return null;

  const metadata: Record<string, string> = {};
  for (const [key, value] of Object.entries(payload.metadata || {})) {
    if (value !== null && value !== undefined) metadata[key] = String(value);
  }

  // A masked card number, e.g. "400000********0000" - last4 is whatever
  // trailing digits survive the masking.
  const cardLast4 = payload.source?.number?.match(/(\d{4})\D*$/)?.[1] || "";

  return {
    id: payload.id,
    status: payload.status,
    amount: Number(payload.amount) || 0,
    currency: payload.currency || "SAR",
    metadata,
    sourceType: payload.source?.type || "",
    sourceCompany: payload.source?.company || "",
    message: payload.source?.message || "",
    cardToken: payload.source?.token || "",
    cardLast4
  };
}

/**
 * Fetches a Payment object's current status directly from Moyasar. Used by
 * the embedded checkout form (Moyasar.js creates the Payment client-side
 * with the publishable key - our server never sees it until the browser
 * reports an id back), never trusting that client-reported status the same
 * way fetchMoyasarInvoice never trusts a webhook body.
 */
export async function fetchMoyasarPayment(id: string): Promise<MoyasarPaymentDetails | null> {
  const secretKey = moyasarSecretKey();
  if (!secretKey || !id) return null;

  const response = await fetch(`https://api.moyasar.com/v1/payments/${encodeURIComponent(id)}`, {
    headers: { Authorization: authorizationHeader(secretKey) }
  });
  if (!response.ok) return null;

  const payload = await response.json().catch(() => null) as RawMoyasarPaymentPayload | null;
  return parseMoyasarPaymentPayload(payload);
}

/**
 * Every Moyasar payment made for one of our rows, found by the row id the card form stamps on it (metadata.payment_id).
 * This is how a paid row is found when the customer's browser never came back to report the payment.
 * Returns null when Moyasar could not be asked, which must never be read as "nothing was paid".
 */
export async function findMoyasarPaymentsForRow(paymentId: string): Promise<MoyasarPaymentDetails[] | null> {
  const secretKey = moyasarSecretKey();
  if (!secretKey || !paymentId) return [];
  try {
    const query = new URLSearchParams({ "metadata[payment_id]": paymentId });
    const response = await fetch(`https://api.moyasar.com/v1/payments?${query}`, {
      headers: { Authorization: authorizationHeader(secretKey) },
      signal: AbortSignal.timeout(8000)
    });
    if (response.status === 404) return [];
    if (!response.ok) return null;
    const payload = await response.json() as { payments?: RawMoyasarPaymentPayload[] } | null;
    if (!Array.isArray(payload?.payments)) return null;
    // The filter is Moyasar's; the match is checked here again, so another row's payment can never be used.
    return payload.payments
      .map(parseMoyasarPaymentPayload)
      .filter((payment): payment is MoyasarPaymentDetails => payment !== null && paymentMatchesRow(payment, paymentId));
  } catch {
    return null;
  }
}

/**
 * The embedded form stamps each card payment with the row it pays for (MoyasarPayForm's metadata). Without this
 * check one paid payment could confirm two pending rows sent at the same moment, since "already used" is only
 * known once the first one has completed.
 */
export function paymentMatchesRow(payment: MoyasarPaymentDetails, paymentId: string) {
  return payment.metadata.payment_id === paymentId;
}

/** Flattens a verified Payment object into the columns we store on our own payment row. */
export function summarizeMoyasarPayment(payment: MoyasarPaymentDetails): GatewayPaymentDetails {
  return {
    gateway: "moyasar",
    gatewayStatus: payment.status,
    gatewayPaymentId: payment.id,
    paymentMethod: [payment.sourceType, payment.sourceCompany].filter(Boolean).join("/"),
    failureReason: payment.status === "paid" ? "" : (payment.message || ""),
    cardToken: payment.cardToken || "",
    cardLast4: payment.cardLast4 || "",
    cardBrand: payment.sourceCompany || ""
  };
}

/**
 * Deletes a saved card token at Moyasar, so the card can no longer be charged through it at all. True when it is
 * gone (deleted now, or Moyasar no longer knows it); false when Moyasar could not be asked or refused. Never throws.
 * Works while auto-renew is switched off too: removing a card must always be possible.
 */
export async function deleteMoyasarToken(token: string): Promise<boolean> {
  const secretKey = moyasarSecretKey();
  if (!secretKey || !token) return false;
  try {
    const response = await fetch(`https://api.moyasar.com/v1/tokens/${encodeURIComponent(token)}`, {
      method: "DELETE",
      headers: { Authorization: authorizationHeader(secretKey) },
      signal: AbortSignal.timeout(10_000)
    });
    if (response.ok || response.status === 404) return true;
    console.error("Moyasar token deletion failed", { status: response.status });
    return false;
  } catch (error) {
    // The token is part of the URL: log the kind of failure only, never the request.
    console.error("Moyasar token deletion failed", { error: error instanceof Error ? error.name : "unknown" });
    return false;
  }
}

/**
 * Charges a previously-saved card token with no cardholder present
 * (merchant-initiated transaction) - used only by the auto-renewal cron
 * (lib/subscriptions.ts's attemptAutoRenewals). This is unverified against
 * a live Moyasar account: if tokenization/MIT isn't actually enabled for
 * this merchant, Moyasar will reject the request and this surfaces that
 * error message directly (never silently pretend it worked) rather than
 * guessing at a different API shape.
 *
 * `unknown` means no clear answer came back (connection lost, or a server error): the card may have been charged,
 * so the caller must not count it as refused.
 */
export async function chargeSavedCard(input: { token: string; amountHalalas: number; description: string; metadata?: Record<string, string> }): Promise<{ ok: true; payment: MoyasarPaymentDetails } | { ok: false; error: string; unknown?: boolean }> {
  if (!isAutoRenewEnabled()) return { ok: false, error: "AUTO_RENEW_DISABLED" };
  const secretKey = moyasarSecretKey();
  if (!secretKey) return { ok: false, error: "MOYASAR_NOT_CONFIGURED" };

  const response = await fetch("https://api.moyasar.com/v1/payments", {
    method: "POST",
    signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: authorizationHeader(secretKey),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      amount: input.amountHalalas,
      currency: "SAR",
      description: input.description,
      source: { type: "token", token: input.token, manual: false, statement_descriptor: paymentStatementDescriptor() },
      metadata: { platform: PAYMENT_PLATFORM_NAME, ...(input.metadata || {}) }
    })
  }).catch((error) => {
    console.error("Moyasar saved-card charge got no answer", { error: error instanceof Error ? error.name : "unknown" });
    return null;
  });
  if (!response) return { ok: false, unknown: true, error: "MOYASAR_UNREACHABLE" };

  const payload = await response.json().catch(() => null) as (RawMoyasarPaymentPayload & {
    message?: string;
    errors?: Record<string, string[]>;
  }) | null;
  if (response.status >= 500 || (response.ok && !payload)) {
    console.error("Moyasar saved-card charge has an unknown outcome", { status: response.status });
    return { ok: false, unknown: true, error: "MOYASAR_UNAVAILABLE" };
  }

  if (!response.ok || !payload?.id || !payload.status) {
    const errorDetail = payload?.errors ? JSON.stringify(payload.errors) : "";
    console.error("Moyasar saved-card charge failed", { status: response.status, payload });
    return { ok: false, error: payload?.message || errorDetail || "MOYASAR_CHARGE_FAILED" };
  }

  const parsed = parseMoyasarPaymentPayload(payload);
  if (!parsed) return { ok: false, error: "MOYASAR_CHARGE_FAILED" };

  return {
    ok: true,
    // A token charge's response doesn't always echo the token back - fall
    // back to the one we charged with, since we already know it's valid.
    payment: { ...parsed, cardToken: parsed.cardToken || input.token }
  };
}

/**
 * Verifies a webhook request came from Moyasar using the shared secret
 * configured on both sides (Moyasar dashboard + MOYASAR_WEBHOOK_SECRET).
 * Moyasar signs webhooks with an HMAC-SHA256 in the `secret_token` field
 * of the payload rather than a header, so this is a direct comparison.
 */
export function verifyMoyasarWebhookSecret(receivedSecret: string | null | undefined) {
  const expected = process.env.MOYASAR_WEBHOOK_SECRET?.trim();
  if (!expected || !receivedSecret) return false;

  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(receivedSecret);
  return expectedBuffer.length === receivedBuffer.length && timingSafeEqual(expectedBuffer, receivedBuffer);
}
