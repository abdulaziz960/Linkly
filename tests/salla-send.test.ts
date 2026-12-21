import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-salla-send.db");
const sendTemplate = vi.fn<(...args: unknown[]) => Promise<{ ok: boolean; error: string }>>(async () => ({ ok: true, error: "" }));
const sendText = vi.fn<(...args: unknown[]) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));
const windowExpired = vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true);

const trackingUrl = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "");
type FetchedOrder = { id: string; reference: string; statusSlug: string; statusLabel: string; customerName: string; customerPhone: string; total: number; currency: string; trackingNumber: string; trackingUrl: string; shippingCompany: string };
const fetchOrder = vi.fn<(...args: unknown[]) => Promise<FetchedOrder | null>>(async () => null);
const sallaOrder = (statusSlug: string, statusLabel: string, phone = "966500000333"): FetchedOrder => ({ id: "1719580747", reference: "555", statusSlug, statusLabel, customerName: "نورة", customerPhone: phone, total: 100, currency: "SAR", trackingNumber: "", trackingUrl: "", shippingCompany: "" });

vi.mock("../lib/salla", async (original) => ({
  ...(await original<typeof import("../lib/salla")>()),
  sallaOrderTrackingUrl: (...args: unknown[]) => trackingUrl(...args),
  fetchSallaOrder: (...args: unknown[]) => fetchOrder(...args),
  listSallaStatuses: async () => [{ slug: "completed", label: "تم التنفيذ" }, { slug: "delivering", label: "جاري التوصيل" }]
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

  it("delivers the same status text again once Salla's retry window has passed", async () => {
    const { handleSallaWebhook, SALLA_REPEAT_WINDOW_MS } = await import("../lib/store-engine");
    const { prisma } = await import("../lib/prisma");
    sendTemplate.mockClear();
    expect(await handleSallaWebhook(message("طلبك جاري التوصيل مرة أخرى"))).toMatchObject({ detail: "sent" });
    // Salla repeating the webhook a moment later is dropped.
    expect(await handleSallaWebhook(message("طلبك جاري التوصيل مرة أخرى"))).toMatchObject({ detail: "duplicate" });
    expect(sendTemplate).toHaveBeenCalledTimes(1);

    // Days later the merchant sets the same status again: the customer gets it.
    const old = new Date(Date.now() - SALLA_REPEAT_WINDOW_MS - 60_000).toISOString();
    await prisma.$executeRaw`UPDATE store_event_log SET created_at = ${old} WHERE tenant_id = 'ten-msg' AND kind = 'salla-order'`;
    expect(await handleSallaWebhook(message("طلبك جاري التوصيل مرة أخرى"))).toMatchObject({ detail: "sent" });
    expect(sendTemplate).toHaveBeenCalledTimes(2);
  });

  it("adds the shipment's tracking link to an order message", async () => {
    const { handleSallaWebhook } = await import("../lib/store-engine");
    trackingUrl.mockResolvedValueOnce("https://track.example/TRK1");
    expect(await handleSallaWebhook(message("طلبك جاري التوصيل"))).toMatchObject({ detail: "sent" });
    expect(trackingUrl).toHaveBeenLastCalledWith("ten-msg", "1");
    expect(sendTemplate.mock.calls.at(-1)![8]).toEqual(["طلبك جاري التوصيل - تتبع شحنتك: https://track.example/TRK1"]);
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

describe("a status changed from Linkly", () => {
  beforeEach(() => {
    windowExpired.mockResolvedValue(true);
  });

  it("sends plain text while the customer's 24 hours are open", async () => {
    const { notifyStatusChangedFromLinkly } = await import("../lib/store-engine");
    windowExpired.mockResolvedValueOnce(false);
    sendText.mockClear();
    fetchOrder.mockResolvedValueOnce(sallaOrder("completed", "تم التنفيذ", "966500000666"));
    expect(await notifyStatusChangedFromLinkly("ten-linkly", "1719580747", "completed")).toEqual({ result: "sent", reason: "" });
    expect(sendText.mock.calls[0][0]).toMatchObject({ tenantId: "ten-linkly", to: "966500000666", text: "أصبحت حالة طلبك رقم 555: تم التنفيذ" });
  });

  it("messages the customer itself, since Salla sends nothing for a change an app makes", async () => {
    const { notifyStatusChangedFromLinkly } = await import("../lib/store-engine");
    const { saveStoreSettings } = await import("../lib/store-settings");
    await saveStoreSettings("ten-linkly", "salla", { sallaMessages: { enabled: true, template: "salla_message" } });
    sendTemplate.mockClear();
    fetchOrder.mockResolvedValueOnce(sallaOrder("completed", "تم التنفيذ"));

    expect(await notifyStatusChangedFromLinkly("ten-linkly", "1719580747", "completed")).toEqual({ result: "sent", reason: "" });
    expect(fetchOrder).toHaveBeenLastCalledWith("ten-linkly", "1719580747");
    expect(sendTemplate.mock.calls[0].slice(0, 3)).toEqual(["ten-linkly", "966500000333", "salla_message"]);
    expect(sendTemplate.mock.calls[0][8]).toEqual(["أصبحت حالة طلبك رقم 555: تم التنفيذ"]);
  });

  it("names the status that was set when Salla still answers with the old one", async () => {
    const { notifyStatusChangedFromLinkly } = await import("../lib/store-engine");
    sendTemplate.mockClear();
    fetchOrder.mockResolvedValueOnce(sallaOrder("in_progress", "قيد التنفيذ", "966500000444"));
    expect(await notifyStatusChangedFromLinkly("ten-linkly", "1719580747", "delivering")).toEqual({ result: "sent", reason: "" });
    expect(sendTemplate.mock.calls[0][8]).toEqual(["أصبحت حالة طلبك رقم 555: جاري التوصيل"]);
  });

  it("uses the status's own order-notification template when one is set", async () => {
    const { notifyStatusChangedFromLinkly } = await import("../lib/store-engine");
    const { saveStoreSettings } = await import("../lib/store-settings");
    await saveStoreSettings("ten-linkly", "salla", { sallaMessages: { enabled: true, template: "salla_message" }, orderNotifications: { shipped: { enabled: true, template: "order_shipped" } } });
    sendTemplate.mockClear();
    fetchOrder.mockResolvedValueOnce(sallaOrder("delivering", "جاري التوصيل", "966500000555"));
    expect(await notifyStatusChangedFromLinkly("ten-linkly", "1719580747", "delivering")).toEqual({ result: "sent", reason: "" });
    expect(sendTemplate.mock.calls[0][2]).toBe("order_shipped");
    expect(sendTemplate.mock.calls[0][8]).toEqual(["نورة", "555", "جاري التوصيل", "-"]);
  });

  it("sends nothing when the order or the customer's number cannot be read", async () => {
    const { notifyStatusChangedFromLinkly } = await import("../lib/store-engine");
    sendTemplate.mockClear();
    fetchOrder.mockResolvedValueOnce(null);
    expect(await notifyStatusChangedFromLinkly("ten-linkly", "1", "completed")).toEqual({ result: "no-order", reason: "تعذر قراءة الطلب من سلة." });
    fetchOrder.mockResolvedValueOnce(sallaOrder("completed", "تم التنفيذ", ""));
    expect(await notifyStatusChangedFromLinkly("ten-linkly", "1", "completed")).toEqual({ result: "no-phone", reason: "الطلب ليس فيه رقم جوال للعميل." });
    fetchOrder.mockRejectedValueOnce(new Error("network"));
    expect((await notifyStatusChangedFromLinkly("ten-linkly", "1", "completed")).result).toBe("error");
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  it("says why when WhatsApp refuses the message", async () => {
    const { notifyStatusChangedFromLinkly } = await import("../lib/store-engine");
    sendTemplate.mockResolvedValueOnce({ ok: false, error: "قالب واتساب غير موجود أو غير معتمد" });
    fetchOrder.mockResolvedValueOnce(sallaOrder("completed", "تم التنفيذ", "966500000777"));
    expect(await notifyStatusChangedFromLinkly("ten-linkly", "1719580747", "completed")).toEqual({ result: "failed", reason: "رفض واتساب الإرسال: قالب واتساب غير موجود أو غير معتمد" });
  });
});
