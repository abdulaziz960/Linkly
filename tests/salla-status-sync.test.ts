import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-salla-status-sync.db");

type Order = { id: string; reference: string; statusSlug: string; statusLabel: string; customerName: string; customerPhone: string; total: number; currency: string; trackingNumber: string; trackingUrl: string; shippingCompany: string; statusId?: string };
const order = (id: string, statusSlug: string, statusLabel: string, phone = `9665000${id.padStart(5, "0")}`): Order => ({ id, reference: `R${id}`, statusSlug, statusLabel, customerName: "نورة", customerPhone: phone, total: 100, currency: "SAR", trackingNumber: "", trackingUrl: "", shippingCompany: "" });

/** The store as Salla would answer: the latest orders and each order's detail. */
let storeOrders: Order[] = [];
const listOrders = vi.fn(async () => ({ ok: true, status: 200, orders: storeOrders }));
const sendTemplate = vi.fn<(...args: unknown[]) => Promise<{ ok: boolean; error: string }>>(async () => ({ ok: true, error: "" }));

vi.mock("../lib/salla", async (original) => ({
  ...(await original<typeof import("../lib/salla")>()),
  listSallaOrders: () => listOrders(),
  fetchSallaOrder: async (_tenantId: string, id: string) => storeOrders.find((item) => item.id === id) ?? null,
  listSallaStatuses: async () => [],
  sallaOrderTrackingUrl: async () => ""
}));
vi.mock("../lib/campaign-engine", () => ({ sendWhatsAppTemplate: (...args: unknown[]) => sendTemplate(...args) }));
vi.mock("../lib/whatsapp-send", async (original) => ({
  ...(await original<typeof import("../lib/whatsapp-send")>()),
  isWhatsAppReplyWindowExpired: async () => true,
  sendWhatsAppTextMessage: async () => ({ ok: true })
}));

const TENANT = "ten-sync";
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-integration-key-with-at-least-32-characters");
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
  const { saveStoreTokens } = await import("../lib/store-connections");
  await saveStoreTokens({ tenantId: TENANT, store: "salla", accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() + 3600_000).toISOString(), merchantId: "m-sync", merchantName: "متجر" });
  const { saveStoreSettings } = await import("../lib/store-settings");
  await saveStoreSettings(TENANT, "salla", { sallaMessages: { enabled: true, template: "salla_message" } });
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
  }
});

beforeEach(() => {
  sendTemplate.mockClear();
  listOrders.mockClear();
});

describe("Salla statuses changed in Salla's dashboard", () => {
  it("takes the first status it sees as the starting point and messages nobody", async () => {
    const { syncSallaOrderStatuses } = await import("../lib/store-engine");
    storeOrders = [order("1", "under_review", "بانتظار المراجعة"), order("2", "in_progress", "قيد التنفيذ")];
    expect(await syncSallaOrderStatuses(TENANT)).toBe(0);
    expect(await syncSallaOrderStatuses(TENANT, later(10))).toBe(0);
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  it("messages the customer once the change has settled, and only once", async () => {
    const { syncSallaOrderStatuses } = await import("../lib/store-engine");
    storeOrders = [order("1", "delivering", "جاري التوصيل"), order("2", "in_progress", "قيد التنفيذ")];
    // Just changed: Salla may still send its own text, so wait.
    expect(await syncSallaOrderStatuses(TENANT)).toBe(0);
    expect(sendTemplate).not.toHaveBeenCalled();

    expect(await syncSallaOrderStatuses(TENANT, later(4))).toBe(1);
    expect(sendTemplate.mock.calls[0].slice(0, 3)).toEqual([TENANT, "966500000001", "salla_message"]);
    expect(sendTemplate.mock.calls[0][8]).toEqual(["أصبحت حالة طلبك رقم R1: جاري التوصيل"]);

    expect(await syncSallaOrderStatuses(TENANT, later(10))).toBe(0);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when Salla already sent its own message for the change", async () => {
    const { syncSallaOrderStatuses, handleSallaWebhook } = await import("../lib/store-engine");
    storeOrders = [order("1", "delivering", "جاري التوصيل"), order("2", "completed", "تم التنفيذ")];
    expect(await syncSallaOrderStatuses(TENANT)).toBe(0);
    // Salla's own text for this order reaches the customer through Linkly a minute later.
    expect(await handleSallaWebhook({ event: "communication.whatsapp.send", merchant: "m-sync", data: { notifiable: ["+966500000002"], type: "order.status.updated", content: "تم تنفيذ طلبك", entity: { id: 2, type: "order" } } })).toMatchObject({ detail: "sent" });
    sendTemplate.mockClear();

    expect(await syncSallaOrderStatuses(TENANT, later(4))).toBe(0);
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  it("does not message again a change made from Linkly", async () => {
    const { syncSallaOrderStatuses, notifyStatusChangedFromLinkly } = await import("../lib/store-engine");
    storeOrders = [order("1", "delivered", "تم التوصيل"), order("2", "completed", "تم التنفيذ")];
    expect(await notifyStatusChangedFromLinkly(TENANT, "1", "delivered")).toEqual({ result: "sent", reason: "" });
    expect(await syncSallaOrderStatuses(TENANT, later(4))).toBe(0);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("skips a change that was changed again before it settled", async () => {
    const { syncSallaOrderStatuses } = await import("../lib/store-engine");
    storeOrders = [order("1", "delivered", "تم التوصيل"), order("2", "canceled", "ملغي")];
    expect(await syncSallaOrderStatuses(TENANT)).toBe(0);
    storeOrders = [order("1", "delivered", "تم التوصيل"), order("2", "restored", "مسترجع")];
    // The order now reads "restored", not the "canceled" that was waiting: nothing for "canceled".
    expect(await syncSallaOrderStatuses(TENANT, later(4))).toBe(0);
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  it("does not read the store when no status message is switched on", async () => {
    const { syncSallaOrderStatuses } = await import("../lib/store-engine");
    const { saveStoreSettings } = await import("../lib/store-settings");
    await saveStoreSettings("ten-off", "salla", { sallaMessages: { enabled: false, template: "" } });
    expect(await syncSallaOrderStatuses("ten-off")).toBe(0);
    expect(listOrders).not.toHaveBeenCalled();
  });

  it("tells apart sub-statuses that share their main status's slug", async () => {
    const { syncSallaOrderStatuses } = await import("../lib/store-engine");
    const sub = (id: string, statusId: string, label: string) => ({ ...order(id, "completed", label), statusId });
    storeOrders = [sub("3", "11", "تم التنفيذ")];
    expect(await syncSallaOrderStatuses(TENANT)).toBe(0);
    storeOrders = [sub("3", "12", "جاري التوصيل")];
    expect(await syncSallaOrderStatuses(TENANT, later(1))).toBe(0);
    expect(await syncSallaOrderStatuses(TENANT, later(5))).toBe(1);
    expect(sendTemplate.mock.calls[0][8]).toEqual(["أصبحت حالة طلبك رقم R3: جاري التوصيل"]);
    storeOrders = [sub("3", "13", "تم التوصيل")];
    expect(await syncSallaOrderStatuses(TENANT, later(6))).toBe(0);
    expect(await syncSallaOrderStatuses(TENANT, later(10))).toBe(1);
    expect(sendTemplate.mock.calls[1][8]).toEqual(["أصبحت حالة طلبك رقم R3: تم التوصيل"]);
  });

  it("does not message again a change from Linkly that Salla showed late", async () => {
    const { syncSallaOrderStatuses, notifyStatusChangedFromLinkly } = await import("../lib/store-engine");
    storeOrders = [order("4", "in_progress", "قيد التنفيذ")];
    expect(await syncSallaOrderStatuses(TENANT)).toBe(0);
    // Salla still answers with the old status right after the change.
    expect((await notifyStatusChangedFromLinkly(TENANT, "4", "delivering")).result).toBe("sent");
    storeOrders = [order("4", "delivering", "جاري التوصيل")];
    expect(await syncSallaOrderStatuses(TENANT, later(20))).toBe(0);
    expect(await syncSallaOrderStatuses(TENANT, later(40))).toBe(0);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });
});

describe("Salla's order.status.updated event", () => {
  const event = (id: number, slug: string, name: string, phone: string) => ({ event: "order.status.updated", merchant: "m-sync", data: { id, reference_id: id, status: { id: slug, slug, name }, customer: { first_name: "نورة", mobile_code: "+966", mobile: phone } } });

  it("queues the change, even for an order the sync never saw, and messages it once settled", async () => {
    const { handleSallaWebhook, syncSallaOrderStatuses } = await import("../lib/store-engine");
    storeOrders = [{ ...order("500", "shipped", "تم الشحن", "966511111111"), statusId: "shipped" }];
    listOrders.mockResolvedValueOnce({ ok: true, status: 200, orders: [] });
    expect(await handleSallaWebhook(event(500, "shipped", "تم الشحن", "511111111"))).toMatchObject({ detail: "queued" });
    expect(sendTemplate).not.toHaveBeenCalled();
    listOrders.mockResolvedValueOnce({ ok: true, status: 200, orders: [] });
    expect(await syncSallaOrderStatuses(TENANT, later(4))).toBe(1);
    expect(sendTemplate.mock.calls[0][8]).toEqual(["أصبحت حالة طلبك رقم R500: تم الشحن"]);

    // The same event again, and the sync reading the order afterwards: no second message.
    expect(await handleSallaWebhook(event(500, "shipped", "تم الشحن", "511111111"))).toMatchObject({ detail: "queued" });
    expect(await syncSallaOrderStatuses(TENANT, later(10))).toBe(0);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });
});

describe("status messages at once (no texts left in Salla)", () => {
  const event = (id: number, slug: string, name: string) => ({ event: "order.status.updated", merchant: "m-now", data: { id, reference_id: id, status: { id: slug, slug, name }, customer: { first_name: "نورة", mobile_code: "+966", mobile: "522222222" } } });

  beforeAll(async () => {
    const { saveStoreTokens } = await import("../lib/store-connections");
    await saveStoreTokens({ tenantId: "ten-now", store: "salla", accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() + 3600_000).toISOString(), merchantId: "m-now", merchantName: "متجر" });
    const { saveStoreSettings } = await import("../lib/store-settings");
    await saveStoreSettings("ten-now", "salla", { sallaMessages: { enabled: true, template: "salla_message", statusNow: true } });
  });

  it("messages the customer the moment Salla reports the change, once", async () => {
    const { handleSallaWebhook, syncSallaOrderStatuses } = await import("../lib/store-engine");
    storeOrders = [{ ...order("700", "delivering", "جاري التوصيل", "966522222222"), trackingUrl: "https://track.example/T7" }];
    expect(await handleSallaWebhook(event(700, "delivering", "جاري التوصيل"))).toMatchObject({ detail: "sent" });
    expect(sendTemplate.mock.calls[0].slice(0, 3)).toEqual(["ten-now", "966522222222", "salla_message"]);
    expect(sendTemplate.mock.calls[0][8]).toEqual(["أصبحت حالة طلبك رقم R700: جاري التوصيل"]);

    expect(await handleSallaWebhook(event(700, "delivering", "جاري التوصيل"))).toMatchObject({ detail: "duplicate" });
    expect(await syncSallaOrderStatuses("ten-now", later(10))).toBe(0);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("does not repeat a change made from Linkly when Salla's event follows", async () => {
    const { handleSallaWebhook, notifyStatusChangedFromLinkly } = await import("../lib/store-engine");
    storeOrders = [order("701", "completed", "تم التنفيذ", "966522222222")];
    expect((await notifyStatusChangedFromLinkly("ten-now", "701", "completed")).result).toBe("sent");
    expect(await handleSallaWebhook(event(701, "completed", "تم التنفيذ"))).toMatchObject({ detail: "duplicate" });
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("lets the sync send a change it sees first without waiting", async () => {
    const { syncSallaOrderStatuses } = await import("../lib/store-engine");
    storeOrders = [order("702", "in_progress", "قيد التنفيذ", "966533333333")];
    expect(await syncSallaOrderStatuses("ten-now")).toBe(0);
    storeOrders = [order("702", "delivered", "تم التوصيل", "966533333333")];
    expect(await syncSallaOrderStatuses("ten-now", later(1))).toBe(1);
  });
});

describe("the status's own order-notification template", () => {
  it("is used by the sync with the order's variables", async () => {
    const { syncSallaOrderStatuses } = await import("../lib/store-engine");
    const { saveStoreSettings } = await import("../lib/store-settings");
    await saveStoreSettings("ten-own", "salla", { sallaMessages: { enabled: true, template: "salla_message" }, orderNotifications: { shipped: { enabled: true, template: "order_shipped" } } });
    storeOrders = [order("600", "in_progress", "قيد التنفيذ")];
    expect(await syncSallaOrderStatuses("ten-own")).toBe(0);
    storeOrders = [{ ...order("600", "delivering", "جاري التوصيل"), trackingUrl: "https://track.example/T6" }];
    expect(await syncSallaOrderStatuses("ten-own", later(1))).toBe(0);
    expect(await syncSallaOrderStatuses("ten-own", later(5))).toBe(1);
    expect(sendTemplate.mock.calls[0].slice(0, 3)).toEqual(["ten-own", "966500000600", "order_shipped"]);
    expect(sendTemplate.mock.calls[0][8]).toEqual(["نورة", "R600", "جاري التوصيل", "https://track.example/T6"]);
  });
});

describe("one notification per event, Salla's own messages off", () => {
  it("sends the status's template at once, since Salla sends nothing to wait for", async () => {
    const { handleSallaWebhook } = await import("../lib/store-engine");
    const { saveStoreTokens } = await import("../lib/store-connections");
    const { saveStoreSettings } = await import("../lib/store-settings");
    await saveStoreTokens({ tenantId: "ten-events", store: "salla", accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() + 3600_000).toISOString(), merchantId: "m-events", merchantName: "متجر" });
    await saveStoreSettings("ten-events", "salla", { sallaMessages: { enabled: false, template: "" }, orderNotifications: { shipped: { enabled: true, template: "salla_order_shipped" }, delivered: { enabled: true, template: "salla_order_delivered" } } });
    const event = (statusId: string, name: string) => ({ event: "order.status.updated", merchant: "m-events", data: { id: 800, reference_id: 800, status: { id: 1, slug: "completed", name: "تم التنفيذ", customized: { id: statusId, name } }, customer: { first_name: "نورة", mobile_code: "+966", mobile: "544444444" } } });
    const sub = (statusId: string, name: string) => ({ ...order("800", "completed", name, "966544444444"), statusId });

    storeOrders = [sub("31", "جاري التوصيل")];
    expect(await handleSallaWebhook(event("31", "جاري التوصيل"))).toMatchObject({ detail: "sent" });
    expect(sendTemplate.mock.calls[0][2]).toBe("salla_order_shipped");

    // Ready for pickup is not a delivery: no message, and the delivered one is kept for later.
    storeOrders = [sub("32", "جاهز للاستلام من الفرع")];
    expect(await handleSallaWebhook(event("32", "جاهز للاستلام من الفرع"))).toMatchObject({ detail: "off" });

    storeOrders = [sub("33", "تم الاستلام من الفرع")];
    expect(await handleSallaWebhook(event("33", "تم الاستلام من الفرع"))).toMatchObject({ detail: "sent" });
    expect(sendTemplate.mock.calls[1][2]).toBe("salla_order_delivered");
    expect(sendTemplate).toHaveBeenCalledTimes(2);
  });
});

describe("a new order whose status changes before Linkly first reads it", () => {
  it("still messages that first change", async () => {
    const { handleSallaWebhook, syncSallaOrderStatuses } = await import("../lib/store-engine");
    const { saveStoreTokens } = await import("../lib/store-connections");
    const { saveStoreSettings } = await import("../lib/store-settings");
    await saveStoreTokens({ tenantId: "ten-race", store: "salla", accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() + 3600_000).toISOString(), merchantId: "m-race", merchantName: "متجر" });
    await saveStoreSettings("ten-race", "salla", { sallaMessages: { enabled: false, template: "" }, orderNotifications: { created: { enabled: true, template: "salla_order_created" }, shipped: { enabled: true, template: "salla_order_shipped" } } });
    const data = (slug: string, name: string) => ({ id: 900, reference_id: 900, status: { id: slug, slug, name }, customer: { first_name: "نورة", mobile_code: "+966", mobile: "555555555" } });

    expect(await handleSallaWebhook({ event: "order.created", merchant: "m-race", data: data("under_review", "بانتظار المراجعة") })).toMatchObject({ detail: "sent" });
    // The merchant moves it on at once; the sync reads it before Salla's status event arrives.
    storeOrders = [{ ...order("900", "delivering", "جاري التوصيل", "966555555555"), statusId: "delivering" }];
    listOrders.mockResolvedValueOnce({ ok: true, status: 200, orders: storeOrders });
    expect(await syncSallaOrderStatuses("ten-race")).toBe(1);
    expect(sendTemplate.mock.calls.at(-1)![2]).toBe("salla_order_shipped");
    expect(await handleSallaWebhook({ event: "order.status.updated", merchant: "m-race", data: data("delivering", "جاري التوصيل") })).toMatchObject({ detail: "duplicate" });
    expect(sendTemplate).toHaveBeenCalledTimes(2);
  });

  it("does not message a new order still awaiting review", async () => {
    const { handleSallaWebhook, syncSallaOrderStatuses } = await import("../lib/store-engine");
    const data = { id: 901, reference_id: 901, status: { id: "under_review", slug: "under_review", name: "بانتظار المراجعة" }, customer: { first_name: "نورة", mobile_code: "+966", mobile: "555555556" } };
    await handleSallaWebhook({ event: "order.created", merchant: "m-race", data });
    sendTemplate.mockClear();
    storeOrders = [{ ...order("901", "under_review", "بانتظار المراجعة", "966555555556"), statusId: "under_review" }];
    expect(await syncSallaOrderStatuses("ten-race", later(5))).toBe(0);
    expect(sendTemplate).not.toHaveBeenCalled();
  });
});

describe("reading Salla's order status", () => {
  it("uses the store's own sub-status name and id", async () => {
    const { normalizeSallaOrder } = await import("../lib/salla");
    const parsed = normalizeSallaOrder({ id: 9, reference_id: 99, status: { id: 1, name: "تم التنفيذ", slug: "completed", customized: { id: 777, name: "جاري التوصيل" } }, customer: {} });
    expect(parsed).toMatchObject({ statusSlug: "completed", statusLabel: "جاري التوصيل", statusId: "777" });
    expect(normalizeSallaOrder({ id: 9, status: { id: 5, name: "قيد التنفيذ", slug: "in_progress" } })).toMatchObject({ statusLabel: "قيد التنفيذ", statusId: "5" });
  });
});
