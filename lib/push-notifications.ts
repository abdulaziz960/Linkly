import { randomUUID } from "crypto";
import webpush from "web-push";
import { FCM_ENDPOINT_PREFIX, fcmConfigured, sendFcm } from "./fcm";
import { prisma } from "./prisma";
import { getAdminPermissions } from "./admin-permission-store";
import { isRemovedPlatformMember, mayOpenLinklyWorkspace } from "./admin-permissions";

const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || "";
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || "";
const vapidSubject = process.env.VAPID_SUBJECT || "mailto:support@linklysa.io";

let configured = false;
function ensureConfigured(): boolean {
  if (configured) return true;
  if (!vapidPublicKey || !vapidPrivateKey) return false;
  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  configured = true;
  return true;
}

/** Browsers need the VAPID keys, the Android app needs Firebase: either one is enough to send. */
function canSend(): boolean {
  return ensureConfigured() || fcmConfigured();
}

export function getVapidPublicKey(): string {
  return vapidPublicKey;
}

export type PushSubscriptionKeys = { endpoint: string; keys: { p256dh: string; auth: string } };

export async function saveSubscription(userId: string, tenantId: string, subscription: PushSubscriptionKeys) {
  await prisma.pushSubscription.upsert({
    where: { endpoint: subscription.endpoint },
    update: { userId, tenantId, p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
    create: {
      id: `push-${randomUUID()}`,
      userId,
      tenantId,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      createdAt: new Date().toISOString()
    }
  });
}

// userId is omitted for the internal dead-subscription cleanup in
// notifyTenant (a delivery failure isn't tied to a request's caller), but
// required from the user-facing unsubscribe route so one logged-in user
// can't remove another user's subscription by guessing/observing its
// endpoint URL.
export async function removeSubscription(endpoint: string, userId?: string) {
  await prisma.pushSubscription.deleteMany({ where: userId ? { endpoint, userId } : { endpoint } });
}

/**
 * Fire-and-forget, mirrors triggerWebhookEvent's shape (lib/webhooks.ts) -
 * never throws back to the caller. Notifies every device subscribed for the
 * whole tenant rather than a specific assignee: Conversation.assignee is a
 * display name (not every conversation has one - see lib/segments.ts's
 * "بدون موظف" default), so there's no reliable per-assignee subscription
 * key to target instead. A dead/expired subscription (410 Gone, or 404 if
 * the push service purged it) is deleted so the table doesn't accumulate
 * stale rows that would fail on every future send.
 */
export type PushPayload = { title: string; body: string; url: string; /** Same tag replaces the earlier notification: use one per conversation so each conversation keeps its own. */ tag?: string };

export async function notifyTenant(tenantId: string, payload: PushPayload): Promise<void> {
  if (!canSend()) return;
  const subscriptions = await withoutRestrictedMembers(tenantId, await prisma.pushSubscription.findMany({ where: { tenantId } }));
  if (!subscriptions.length) return;

  await deliverToSubscriptions(subscriptions, payload);
}

/**
 * A device registered before its owner lost access to Linkly's own workspace (a team member without the permission)
 * must not keep receiving that workspace's messages.
 */
export async function withoutRestrictedMembers<T extends { userId: string }>(tenantId: string, subscriptions: T[]): Promise<T[]> {
  if (!subscriptions.length) return subscriptions;
  const members = await prisma.userAccount.findMany({
    where: { tenantId, OR: [{ isPlatformAdmin: 1 }, { id: { startsWith: "user-platform-" } }] },
    select: { id: true, tenantId: true, role: true, isPlatformAdmin: true }
  });
  const blocked = new Set<string>();
  for (const member of members) {
    if (isRemovedPlatformMember(member)) blocked.add(member.id);
    else if (member.isPlatformAdmin === 1 && !mayOpenLinklyWorkspace(await getAdminPermissions(member.id))) blocked.add(member.id);
  }
  return blocked.size ? subscriptions.filter((subscription) => !blocked.has(subscription.userId)) : subscriptions;
}

/**
 * Same delivery as notifyTenant, but targeted at specific accounts
 * (UserAccount.id) rather than every device on the tenant - for alerts
 * that only concern particular people, like an unanswered-conversation
 * escalation going to a team's supervisor and the tenant owner.
 */
export async function notifyUsers(userIds: string[], payload: PushPayload): Promise<void> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length || !canSend()) return;
  const subscriptions = await prisma.pushSubscription.findMany({ where: { userId: { in: ids } } });
  if (!subscriptions.length) return;

  await deliverToSubscriptions(subscriptions, payload);
}

export type PushOutcome = { devices: number; accepted: number; gone: number; failed: number; statuses: number[] };

/** Sends a test notification to one account's devices and reports what happened (the "test notifications" button). */
export async function sendTestPush(userId: string, payload: PushPayload): Promise<PushOutcome & { configured: boolean }> {
  if (!canSend()) return { configured: false, devices: 0, accepted: 0, gone: 0, failed: 0, statuses: [] };
  const subscriptions = await prisma.pushSubscription.findMany({ where: { userId } });
  if (!subscriptions.length) return { configured: true, devices: 0, accepted: 0, gone: 0, failed: 0, statuses: [] };
  return { configured: true, ...(await deliverToSubscriptions(subscriptions, payload)) };
}

/** Push services refuse a notification above 4096 bytes, and a phone shows only the first lines anyway. */
const MAX_BODY_CHARACTERS = 500;

async function deliverToSubscriptions(
  registered: Array<{ userId: string; endpoint: string; p256dh: string; auth: string }>,
  fullPayload: PushPayload
): Promise<PushOutcome> {
  // By whole characters, so an emoji is never cut in half.
  const payload = { ...fullPayload, body: [...fullPayload.body].slice(0, MAX_BODY_CHARACTERS).join("") };
  const isApp = (subscription: { endpoint: string }) => subscription.endpoint.startsWith(FCM_ENDPOINT_PREFIX);
  // A disabled account is signed out everywhere, but its devices stay registered: they must not keep receiving customers' messages.
  const disabled = new Set((await prisma.userAccount.findMany({
    where: { id: { in: [...new Set(registered.map((subscription) => subscription.userId))] }, disabled: 1 },
    select: { id: true }
  })).map((account) => account.id));
  const subscriptions = registered.filter((subscription) =>
    !disabled.has(subscription.userId) && (isApp(subscription) ? fcmConfigured() : ensureConfigured()));
  const body = JSON.stringify(payload);
  const outcome = { devices: subscriptions.length, accepted: 0, gone: 0, failed: 0, statuses: [] as number[] };

  await Promise.allSettled(subscriptions.map(async (subscription) => {
    try {
      if (isApp(subscription)) await sendFcm(subscription.endpoint, payload);
      else await webpush.sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        body,
        // A new customer message is time-sensitive. With normal urgency phones in battery saving hold the
        // notification until the app is opened again; "high" delivers it at once. It is dropped after a day.
        { urgency: "high", TTL: 86400 }
      );
      outcome.accepted++;
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode) outcome.statuses.push(statusCode);
      if (statusCode === 404 || statusCode === 410) {
        outcome.gone++;
        await prisma.pushSubscription.deleteMany({ where: { endpoint: subscription.endpoint } }).catch(() => {});
      } else {
        outcome.failed++;
        console.error(`Push delivery failed for ${subscription.endpoint}`, error);
      }
    }
  }));
  // One line per send, so "the notification never came" can be traced: how many devices, how many the push service accepted.
  console.info(`Push sent: tag=${payload.tag || "-"} devices=${outcome.devices} accepted=${outcome.accepted} gone=${outcome.gone} failed=${outcome.failed}${outcome.statuses.length ? ` statuses=${outcome.statuses.join(",")}` : ""}`);
  return outcome;
}
