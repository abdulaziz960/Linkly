import { createHmac } from "crypto";
import { readFileSync } from "fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("OAuth state protection", () => {
  it("accepts an untampered state for the matching nonce and rejects replay/tampering", async () => {
    vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
    const { createOAuthState, verifyOAuthState } = await import("../lib/oauth-state");

    const issued = createOAuthState("meta", { channel: "instagram" });
    expect(verifyOAuthState(issued.state, "meta", issued.nonce)).toEqual({ channel: "instagram" });
    expect(verifyOAuthState(issued.state, "meta", "wrong-nonce")).toBeNull();
    expect(verifyOAuthState(`${issued.state.slice(0, -1)}x`, "meta", issued.nonce)).toBeNull();
  });
});

describe("trusted proxy rate-limit identity", () => {
  it("does not trust spoofable forwarded headers unless the deployment opts in", async () => {
    const { getClientIp } = await import("../lib/rate-limit");
    const request = new Request("http://localhost", {
      headers: { "x-forwarded-for": "203.0.113.10" }
    });

    expect(getClientIp(request)).toBe("unknown");
  });

  it("uses forwarded headers once the deployment opts in", async () => {
    vi.stubEnv("TRUST_PROXY_HEADERS", "true");
    const { getClientIp } = await import("../lib/rate-limit");
    const request = new Request("http://localhost", {
      headers: { "x-forwarded-for": "203.0.113.10" }
    });

    expect(getClientIp(request)).toBe("203.0.113.10");
  });

  it("trusts only the last hop the reverse proxy itself appended, not a client-forged prefix", async () => {
    vi.stubEnv("TRUST_PROXY_HEADERS", "true");
    const { getClientIp } = await import("../lib/rate-limit");
    // Cloud Run (and any standard proxy) appends what it saw rather than
    // replacing the header - a client can still send its own
    // X-Forwarded-For with a forged IP prepended before that.
    const request = new Request("http://localhost", {
      headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.10" }
    });

    expect(getClientIp(request)).toBe("203.0.113.10");
  });

  describe("behind the load balancer", () => {
    const clientIp = async (forwardedFor: string) => {
      vi.stubEnv("TRUST_PROXY_HEADERS", "true");
      const { getClientIp } = await import("../lib/rate-limit");
      return getClientIp(new Request("http://localhost", { headers: { "x-forwarded-for": forwardedFor } }));
    };

    it("tells two visitors apart instead of returning the load balancer for both", async () => {
      expect(await clientIp("203.0.113.10,34.160.198.247")).toBe("203.0.113.10");
      expect(await clientIp("203.0.113.11, 34.160.198.247")).toBe("203.0.113.11");
    });

    it("ignores addresses the client wrote itself", async () => {
      expect(await clientIp("198.51.100.1, 34.160.198.247, 203.0.113.10, 34.160.198.247")).toBe("203.0.113.10");
    });

    it("is not fooled by the load balancer's address in a request sent straight to run.app", async () => {
      expect(await clientIp("198.51.100.1, 34.160.198.247, 203.0.113.10")).toBe("203.0.113.10");
    });

    it("follows LOAD_BALANCER_IPS when the address changes", async () => {
      vi.stubEnv("LOAD_BALANCER_IPS", "192.0.2.1, 192.0.2.2");
      expect(await clientIp("203.0.113.10, 192.0.2.2")).toBe("203.0.113.10");
    });
  });
});

describe("Telegram webhook hardening", () => {
  it("rejects production webhooks when no tenant secret is configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.doMock("../lib/database", () => ({
      getIntegrationSettings: vi.fn(async () => ({ verifyToken: "" }))
    }));
    vi.doMock("../lib/telegram-inbox", () => ({
      storeTelegramMessage: vi.fn()
    }));
    vi.doMock("../lib/bot-engine", () => ({
      runTelegramBot: vi.fn()
    }));

    const { POST } = await import("../app/api/telegram/webhook/route");
    const response = await POST(new NextRequest("http://localhost/api/telegram/webhook?tenant=tenant-a", {
      method: "POST",
      body: JSON.stringify({ update_id: 1, message: { chat: { id: 1 }, text: "hi" } })
    }));

    expect(response.status).toBe(401);
  });

  it("accepts only the exact configured Telegram secret", async () => {
    vi.doMock("../lib/database", () => ({
      getIntegrationSettings: vi.fn(async () => ({ verifyToken: "telegram-secret" }))
    }));
    const storeTelegramMessage = vi.fn(async () => ({ conversationId: "conv-1" }));
    vi.doMock("../lib/telegram-inbox", () => ({ storeTelegramMessage }));
    vi.doMock("../lib/bot-engine", () => ({
      runTelegramBot: vi.fn()
    }));

    const { POST } = await import("../app/api/telegram/webhook/route");
    const rejected = await POST(new NextRequest("http://localhost/api/telegram/webhook?tenant=tenant-a", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "wrong" },
      body: JSON.stringify({ update_id: 1, message: { chat: { id: 1 }, text: "hi" } })
    }));
    const accepted = await POST(new NextRequest("http://localhost/api/telegram/webhook?tenant=tenant-a", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "telegram-secret" },
      body: JSON.stringify({ update_id: 2, message: { chat: { id: 1 }, text: "hi" } })
    }));

    expect(rejected.status).toBe(401);
    expect(accepted.status).toBe(200);
    expect(storeTelegramMessage).toHaveBeenCalledOnce();
  });
});

describe("Meta webhook status isolation", () => {
  it("keeps provider signature verification timing-safe", async () => {
    const { verifyPrefixedHmac } = await import("../lib/webhook-security");
    const payload = JSON.stringify({ entry: [] });
    const signature = `sha256=${createHmac("sha256", "meta-secret").update(payload).digest("hex")}`;

    expect(verifyPrefixedHmac(payload, signature, ["meta-secret"], "hex")).toBe(true);
    expect(verifyPrefixedHmac(payload, signature, [""], "hex")).toBe(false);
  });
});

describe("production schema compatibility", () => {
  it("repairs required payment columns before the broad runtime-repair guard returns", () => {
    const source = readFileSync(new URL("../lib/database.ts", import.meta.url), "utf8");
    const requiredMigrationCall = source.indexOf("await runRequiredProductionMigrations()");
    const productionGuard = source.indexOf('process.env.NODE_ENV === "production"');

    expect(requiredMigrationCall).toBeGreaterThan(-1);
    expect(productionGuard).toBeGreaterThan(requiredMigrationCall);
    expect(source).toContain("subscription_payments ADD COLUMN IF NOT EXISTS amount_halalas");
    expect(source).toContain("campaign_payments ADD COLUMN IF NOT EXISTS amount_halalas");
  });

  it("creates the developer API/webhooks tables before the broad runtime-repair guard returns", () => {
    // Regression check for a real production 500: these tables were only
    // ever created in the runtime-repair section the production guard
    // above skips entirely, so /api/developer/keys and
    // /api/developer/webhooks 500ed with "table does not exist" in prod.
    const source = readFileSync(new URL("../lib/database.ts", import.meta.url), "utf8");
    const functionStart = source.indexOf("async function runRequiredProductionMigrations()");
    const functionBody = source.slice(functionStart, source.indexOf("\nasync function", functionStart + 1));

    expect(functionStart).toBeGreaterThan(-1);
    expect(functionBody).toContain("CREATE TABLE IF NOT EXISTS api_keys");
    expect(functionBody).toContain("CREATE TABLE IF NOT EXISTS webhooks");
    expect(functionBody).toContain("CREATE TABLE IF NOT EXISTS webhook_deliveries");
  });
});
