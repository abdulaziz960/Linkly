import { outboundSignal } from "./outbound-timeout";
import type { PushPayload } from "./push-notifications";

/**
 * Notifications for the Android app (mobile/), sent through Firebase Cloud Messaging.
 * On Cloud Run the service's own account signs the request, so there is no key to store: it needs the
 * "Firebase Cloud Messaging API Admin" role in the project named by FIREBASE_PROJECT_ID.
 */

/** App devices share the push_subscriptions table with browsers: the endpoint is this prefix plus the device token. */
export const FCM_ENDPOINT_PREFIX = "fcm:";

const TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";
let accessToken: { value: string; expiresAt: number } | null = null;

export function fcmConfigured() {
  return Boolean(process.env.FIREBASE_PROJECT_ID);
}

async function getAccessToken() {
  if (accessToken && accessToken.expiresAt > Date.now()) return accessToken.value;
  const response = await fetch(TOKEN_URL, { headers: { "Metadata-Flavor": "Google" }, signal: outboundSignal() });
  if (!response.ok) throw new Error(`No Google access token (${response.status})`);
  const body = (await response.json()) as { access_token: string; expires_in: number };
  accessToken = { value: body.access_token, expiresAt: Date.now() + (body.expires_in - 60) * 1000 };
  return accessToken.value;
}

/** Throws an error carrying `statusCode`, like web-push does; 404 means the app was removed from that device. */
export async function sendFcm(endpoint: string, payload: PushPayload) {
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${process.env.FIREBASE_PROJECT_ID}/messages:send`, {
    method: "POST",
    signal: outboundSignal(),
    headers: { Authorization: `Bearer ${await getAccessToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token: endpoint.slice(FCM_ENDPOINT_PREFIX.length),
        notification: { title: payload.title, body: payload.body },
        data: { url: payload.url, tag: payload.tag || "" },
        android: { priority: "HIGH", ttl: "86400s", notification: { channel_id: "messages", ...(payload.tag ? { tag: payload.tag } : {}) } }
      }
    })
  });
  if (!response.ok) throw Object.assign(new Error(`FCM ${response.status}: ${(await response.text()).slice(0, 300)}`), { statusCode: response.status });
}
