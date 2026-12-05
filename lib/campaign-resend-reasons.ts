import type { FailureReasonKey } from "./campaign-metrics";

/** Failures worth another try. The others would fail again: not on WhatsApp, rejected, blocked, or held in a Meta experiment. */
export const RESENDABLE_REASONS: FailureReasonKey[] = ["payment_issue", "rate_limit", "insufficient_balance", "meta_limit", "other"];

/** Ticked when the window opens: their cause is fixed on the sender's side. The marketing limit needs time, "other" a look. */
export const DEFAULT_RESEND_REASONS: FailureReasonKey[] = ["payment_issue", "rate_limit", "insufficient_balance"];

/** How many numbers one press may send; 0 means all of them. */
export const RESEND_BATCH_SIZES = [500, 1000, 5000, 0] as const;

export type ResendSummary = { reasons: Array<{ key: FailureReasonKey; count: number }>; balance: number };
