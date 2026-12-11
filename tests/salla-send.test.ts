import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-salla-send.db");
const sendTemplate = vi.fn<(...args: unknown[]) => Promise<{ ok: boolean; error: string }>>(async () => ({ ok: true, error: "" }));
const sendText = vi.fn<(...args: unknown[]) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
const windowExpired = vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true);

const trackingUrl = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "");

vi.mock("../lib/salla", async (original) => ({
  ...(await original<typeof import("../lib/salla")>()),
  sallaOrderTrackingUrl: (...args: unknown[]) => trackingUrl(...args)
}));
vi.mock("../lib/campaign-engine", () => ({ sendWhatsAppTemplate: (...args: unknown[]) => sendTemplate(...args) }));
vi.mock("../lib/whatsapp-send", async (original) => ({
  ...(await original<typeof import("../lib/whatsapp-send")>()),
  isWhatsAppReplyWindowExpired: (...args: unknown[]) => windowExpired(...args),
  sendWhatsAppTextMessage: (...args: unknown[]) => sendText(...args)
}));

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-integration-key-with-at-least-32-characters");
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
  const { saveStoreTokens } = await import("../lib/store-connections");
  await saveStoreTokens({ tenantId: "ten-msg", store: "salla", accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() + 3600_000).toISOString(), merchantId: "m-msg", merchantName: "متجر" });
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
  }
});

const message = (content: string, type = "order.status.updated") => ({
  event: "communication.whatsapp.send",
  merchant: "m-msg",
  data: { notifiable: ["+966500000111"], type, content, entity: { id: 1, type: "order" } }
});

describe("delivering Salla's messages", () => {
  it("fails without a template once the window is closed, then uses the chosen template", async () => {
    const { handleSallaWebhook } = await import("../lib/store-engine");
    const { saveStoreSettings } = await import("../lib/store-settings");
    expect(await handleSallaWebhook(message("طلبك قيد التجهيز"))).toMatchObject({ detail: "failed" });
    expect(sendTemplate).not.toHaveBeenCalled();

    await saveStoreSettings("ten-msg", "salla", { sallaMessages: { enabled: true, template: "salla_notice" } });
    expect(await handleSallaWebhook(message("طلبك\nفي الطريق"))).toMatchObject({ detail: "sent" });
    expect(sendTemplate.mock.calls[0].slice(0, 3)).toEqual(["ten-msg", "966500000111", "salla_notice"]);
    expect(sendTemplate.mock.calls[0][8]).toEqual(["طلبك - في الطريق"]);
    expect(await handleSallaWebhook(message("طلبك\nفي الطريق"))).toMatchObject({ detail: "duplicate" });
  });

  it("adds the shipment's tracking link to an order message", async () => {
    const { handleSallaWebhook } = await import("../lib/store-engine");
    trackingUrl.mockResolvedValueOnce("https://track.example/TRK1");
    expect(await handleSallaWebhook(message("طلبك جاري التوصيل"))).toMatchObject({ detail: "sent" });
    expect(trackingUrl).toHaveBeenLastCalledWith("ten-msg", "1");
    expect(sendTemplate.mock.calls.at(-1)![8]).toEqual(["طلبك جاري التوصيل - تتبع شحنتك: https://track.example/TRK1"]);
  });

  it("sends the shipped and delivered notifications itself while Salla sends the other statuses", async () => {
    const { handleSallaWebhook } = await import("../lib/store-engine");
    const { saveStoreSettings } = await import("../lib/store-settings");
    await saveStoreSettings("ten-msg", "salla", {
      sallaMessages: { enabled: true, template: "salla_notice" },
      orderNotifications: { shipped: { enabled: true, template: "salla_order_shipped" }, delivered: { enabled: true, template: "salla_order_delivered" }, processing: { enabled: true, template: "salla_order_processing" } }
    });
    await handleSallaWebhook(message("طلبك قيد التنفيذ", "order.status.updated"));
    sendTemplate.mockClear();
    trackingUrl.mockResolvedValueOnce("https://track.example/TRK9");
    const order = (id: number, slug: string, name: string) => ({ event: "order.status.updated", merchant: "m-msg", data: { id, status: { slug, name }, customer: { first_name: "سارة", mobile_code: "+966", mobile: "500000222" } } });

    expect(await handleSallaWebhook(order(901, "in_progress", "قيد التنفيذ"))).toMatchObject({ detail: "salla-sends" });
    expect(sendTemplate).not.toHaveBeenCalled();

    expect(await handleSallaWebhook(order(901, "delivering", "جاري التوصيل"))).toMatchObject({ detail: "sent" });
    expect(sendTemplate.mock.calls[0].slice(0, 3)).toEqual(["ten-msg", "966500000222", "salla_order_shipped"]);
    expect(sendTemplate.mock.calls[0][8]).toEqual(["سارة", "901", "جاري التوصيل", "https://track.example/TRK9"]);

    expect(await handleSallaWebhook(order(901, "delivered", "تم التوصيل"))).toMatchObject({ detail: "sent" });
    expect(sendTemplate.mock.calls[1][2]).toBe("salla_order_delivered");
    expect(await handleSallaWebhook(order(901, "delivering", "جاري التوصيل"))).toMatchObject({ detail: "duplicate" });
  });

  it("sends the text as it is while the window is open, and nothing when switched off", async () => {
    const { handleSallaWebhook } = await import("../lib/store-engine");
    const { saveStoreSettings } = await import("../lib/store-settings");
    windowExpired.mockResolvedValue(false);
    expect(await handleSallaWebhook(message("وصل طلبك"))).toMatchObject({ detail: "sent" });
    expect(sendText.mock.calls[0][0]).toMatchObject({ tenantId: "ten-msg", to: "966500000111", text: "وصل طلبك" });

    await saveStoreSettings("ten-msg", "salla", { sallaMessages: { enabled: false, template: "" } });
    expect(await handleSallaWebhook(message("رسالة أخرى"))).toMatchObject({ detail: "off" });
    expect(sendText).toHaveBeenCalledTimes(1);
  });
});
