import { createHash } from "crypto";
import { prisma } from "./prisma";

let tablePromise: Promise<unknown> | null = null;

function rateLimitKey(namespace: string, identifier: string) {
  return createHash("sha256").update(`${namespace}:${identifier}`).digest("hex");
}
async function ensureRateLimitTable() {
  if (process.env.NODE_ENV === "production") return;

  tablePromise ??= prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    reset_at TEXT NOT NULL
  )`).catch((error) => {
    tablePromise = null;
    throw error;
  });
  await tablePromise;
}

// The public address linklysa.io points to. If it ever changes, set LOAD_BALANCER_IPS (comma-separated):
// with an unknown address here, every visitor would share one rate limit.
const DEFAULT_LOAD_BALANCER_IPS = "34.160.198.247";

function loadBalancerAddresses() {
  return (process.env.LOAD_BALANCER_IPS || DEFAULT_LOAD_BALANCER_IPS).split(",").map((address) => address.trim());
}

export function getClientIp(request: Request): string {
  // Opt in only after the reverse proxy in front of this app strips
  // client-supplied forwarding headers and rewrites them itself.
  const trustProxyHeaders = process.env.TRUST_PROXY_HEADERS === "true";
  if (!trustProxyHeaders) return "unknown";

  // Only the end of X-Forwarded-For can be trusted: a client may send its own header, and what it wrote stays in front.
  // - Through the load balancer the list ends with "client, load balancer", so the client is the entry before the last.
  // - Straight to the run.app address, Cloud Run adds the client last. A client can write the load balancer's address
  //   into its own header, but never as the last entry, so it cannot pass for a request that came through it.
  const hops = (request.headers.get("x-forwarded-for") ?? "").split(",").map((hop) => hop.trim()).filter(Boolean);
  if (hops.length > 1 && loadBalancerAddresses().includes(hops[hops.length - 1])) hops.pop();
  const forwarded = hops.pop();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
}

export function requestIdentifier(request: Request, secondary = "") {
  return `${getClientIp(request)}:${secondary.trim().toLowerCase()}`;
}

export async function consumeRateLimit(namespace: string, identifier: string, limit: number, windowMs: number) {
  await ensureRateLimitTable();
  const key = rateLimitKey(namespace, identifier);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const resetAt = new Date(now + windowMs).toISOString();

  return prisma.$transaction(async (tx) => {
    await tx.rateLimit.upsert({
      where: { key },
      update: {},
      create: { key, count: 0, resetAt }
    });

    await tx.rateLimit.updateMany({
      where: { key, resetAt: { lte: nowIso } },
      data: { count: 0, resetAt }
    });

    const claimed = await tx.rateLimit.updateMany({
      where: { key, resetAt: { gt: nowIso }, count: { lt: limit } },
      data: { count: { increment: 1 } }
    });
    const current = await tx.rateLimit.findUnique({ where: { key } });
    const currentReset = current ? new Date(current.resetAt).getTime() : now + windowMs;
    if (claimed.count !== 1) {
      return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((currentReset - now) / 1000)) };
    }

    return { allowed: true, remaining: Math.max(0, limit - (current?.count || 0)), retryAfterSeconds: Math.ceil((currentReset - now) / 1000) };
  });
}

/** A successful authentication is not a failed-login attempt. Keep the
 *  protection for repeated bad credentials without locking out legitimate
 *  users who sign in on several devices or test sessions. */
export async function clearRateLimit(namespace: string, identifier: string) {
  await prisma.rateLimit.deleteMany({ where: { key: rateLimitKey(namespace, identifier) } });
}
