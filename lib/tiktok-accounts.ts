import { prisma } from "./prisma";
import { decryptSecret, encryptSecret } from "./secret-storage";
import { tiktokAdsAppId, tiktokAdsConfigured, tiktokAdsSecret } from "./tiktok-leads";

/**
 * Authorization of a TikTok account holder for organic comments (TikTok API for Business, "TikTok accounts"
 * scopes). Separate from the Login Kit connection of the "tiktok" channel and from the advertiser authorization
 * used for lead forms: it has its own tokens, its own redirect URL and its own table.
 */
const API = "https://business-api.tiktok.com/open_api/v1.3";
// video.list ("Get account media"): the sync lists the account's recent videos first, then reads each one's
// comments, and every comment shows the video it was written on.
export const TIKTOK_ACCOUNT_SCOPES = "video.list,comment.list,comment.list.manage";
export { tiktokAdsConfigured as tiktokAccountsConfigured };

let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= prisma
    .$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS tiktok_account_connections (
      tenant_id TEXT PRIMARY KEY,
      open_id TEXT NOT NULL,
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL DEFAULT '',
      expires_at BIGINT NOT NULL DEFAULT 0,
      refresh_expires_at BIGINT NOT NULL DEFAULT 0,
      scope TEXT NOT NULL DEFAULT '',
      connected_by TEXT NOT NULL DEFAULT '',
      connected_at TEXT NOT NULL
    )`)
    .then(() => undefined)
    .catch((error) => {
      ready = null;
      throw error;
    });
  return ready;
}

type TokenData = { access_token?: string; refresh_token?: string; open_id?: string; expires_in?: number; refresh_token_expires_in?: number; scope?: string };
type TokenResult = { ok: true; data: Required<Pick<TokenData, "access_token">> & TokenData } | { ok: false; error: string };

async function tokenRequest(body: Record<string, string>): Promise<TokenResult> {
  try {
    const response = await fetch(`${API}/tt_user/oauth2/${body.grant_type === "refresh_token" ? "refresh_token" : "token"}/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: tiktokAdsAppId(), client_secret: tiktokAdsSecret(), ...body }),
      signal: AbortSignal.timeout(10000)
    });
    const payload = (await response.json().catch(() => null)) as { code?: number; message?: string; data?: TokenData } | null;
    if (!response.ok || !payload || payload.code !== 0 || !payload.data?.access_token) {
      return { ok: false, error: `${payload?.code ?? response.status}: ${payload?.message || "request failed"}` };
    }
    return { ok: true, data: { ...payload.data, access_token: payload.data.access_token } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "request failed" };
  }
}

export const exchangeTikTokAccountCode = (code: string, redirectUri: string) =>
  tokenRequest({ grant_type: "authorization_code", auth_code: code, redirect_uri: redirectUri });

export async function saveTikTokAccountAuthorization(input: { tenantId: string; connectedBy: string; token: Extract<TokenResult, { ok: true }>["data"] }) {
  await ensureTable();
  const { token } = input;
  const now = Date.now();
  const expiresAt = now + (token.expires_in ?? 86400) * 1000;
  const refreshExpiresAt = token.refresh_token ? now + (token.refresh_token_expires_in ?? 365 * 86400) * 1000 : 0;
  await prisma.$executeRaw`DELETE FROM tiktok_account_connections WHERE tenant_id = ${input.tenantId}`;
  await prisma.$executeRaw`INSERT INTO tiktok_account_connections (tenant_id, open_id, access_token, refresh_token, expires_at, refresh_expires_at, scope, connected_by, connected_at) VALUES (${input.tenantId}, ${token.open_id || ""}, ${encryptSecret(token.access_token)}, ${token.refresh_token ? encryptSecret(token.refresh_token) : ""}, ${expiresAt}, ${refreshExpiresAt}, ${token.scope || ""}, ${input.connectedBy}, ${new Date(now).toISOString()})`;
}

type Row = { open_id: string; access_token: string; refresh_token: string; expires_at: bigint | number; refresh_expires_at: bigint | number };

/** The workspace's open_id and a token that is still valid (refreshed when it is about to expire), or null when comments were never authorized. */
export async function getTikTokAccountAuth(tenantId: string, now = Date.now()): Promise<{ businessId: string; accessToken: string } | null> {
  await ensureTable();
  const rows = await prisma.$queryRaw<Row[]>`SELECT open_id, access_token, refresh_token, expires_at, refresh_expires_at FROM tiktok_account_connections WHERE tenant_id = ${tenantId}`;
  const row = rows[0];
  if (!row) return null;
  const accessToken = decryptSecret(row.access_token);
  const refreshToken = row.refresh_token ? decryptSecret(row.refresh_token) : "";
  if (Number(row.expires_at) - now > 5 * 60 * 1000 || !refreshToken) {
    return accessToken ? { businessId: row.open_id, accessToken } : null;
  }

  const refreshed = await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
  if (!refreshed.ok) {
    console.error("TikTok account token refresh failed", refreshed.error);
    return null;
  }
  const next = refreshed.data;
  const expiresAt = now + (next.expires_in ?? 86400) * 1000;
  await prisma.$executeRaw`UPDATE tiktok_account_connections SET access_token = ${encryptSecret(next.access_token)}, refresh_token = ${next.refresh_token ? encryptSecret(next.refresh_token) : row.refresh_token}, expires_at = ${expiresAt} WHERE tenant_id = ${tenantId}`;
  return { businessId: row.open_id, accessToken: next.access_token };
}
