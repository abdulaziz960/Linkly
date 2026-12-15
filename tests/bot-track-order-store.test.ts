import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-bot-track-order-store.db");
const tenantId = "tenant-bot-track-store";

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-integration-key-with-at-least-32-characters");
});

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

const sallaOrder = {
  id: "9001",
  reference_id: "230145",
  status: { slug: "in_progress", name: "قيد التنفيذ" },
  customer: { first_name: "سارة", mobile: "500000077", mobile_code: "+966" },
  total: { amount: 174, currency: "SAR" },
  shipments: []
};

describe("the bot's order-tracking step with a Salla store", () => {
  it("asks for the order number when the phone has no Salla order, then answers the number sent alone", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { encryptSecret } = await import("../lib/secret-storage");
    const { saveStoreTokens } = await import("../lib/store-connections");
    const { setBotEnabled, saveBotNodes, runWhatsAppBot } = await import("../lib/bot-engine");
    const { handleOrderInquiry } = await import("../lib/store-engine");
    const { DEFAULT_STORE_SETTINGS } = await import("../lib/store-settings");
    const { storeWhatsAppMessage } = await import("../lib/whatsapp-inbox");
    await ensureSchema();

    await prisma.integrationSetting.create({
      data: {
        id: `wa-${tenantId}`, tenantId, provider: "whatsapp_cloud", status: "connected",
        businessName: "", wabaName: "", phoneNumber: "", phoneNumberId: "pnid-ts", wabaId: "waba-ts",
        appId: "", configId: "", verifyToken: "", accessToken: encryptSecret("tok"),
        webhookUrl: "/api/meta/webhook", updatedAt: new Date().toISOString()
      }
    });
    await saveStoreTokens({ tenantId, store: "salla", accessToken: "access", refreshToken: "refresh", expiresAt: new Date(Date.now() + 3600_000).toISOString(), merchantId: "m-ts", merchantName: "متجر" });
    await setBotEnabled(tenantId, "whatsapp", true);
    await saveBotNodes(tenantId, "whatsapp", [{ id: "t1", type: "تتبع الطلب", title: "تتبع", content: { kind: "message", text: "ما لقينا طلبات لك", next: null } }]);

    const texts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      if (href.includes("api.salla.dev")) {
        // The phone chatting (…0088) has no order in the recent list; the number it sends belongs to it on Salla's side.
        if (href.includes("/orders?page=")) return new Response(JSON.stringify({ data: [] }));
        if (href.includes("/orders?reference_id=230145")) return new Response(JSON.stringify({ data: [{ ...sallaOrder, customer: { ...sallaOrder.customer, mobile: "500000088" } }] }));
        if (href.includes("/orders/9001")) return new Response(JSON.stringify({ data: { ...sallaOrder, customer: { ...sallaOrder.customer, mobile: "500000088" } } }));
        return new Response(JSON.stringify({ data: [] }));
      }
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body?.text?.body) texts.push(body.text.body);
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${texts.length}` }] }));
    }));

    const stored = await storeWhatsAppMessage({ tenantId, phone: "966500000088", text: "مرحبا", direction: "in" });
    await runWhatsAppBot({ tenantId, conversationId: stored.conversationId, phone: "966500000088" });
    expect(texts.at(-1)).toBe(DEFAULT_STORE_SETTINGS.orderLookup.askNumberText);
    expect(texts).not.toContain("ما لقينا طلبات لك");

    expect(await handleOrderInquiry({ tenantId, conversationId: stored.conversationId, phone: "966500000088", text: "230145" })).toBe(true);
    expect(texts.at(-1)).toContain("230145");
    expect(texts.at(-1)).toContain("قيد التجهيز");
  });
});
