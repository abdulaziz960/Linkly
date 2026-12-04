import { createHmac } from "crypto";
import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dbPath = join(process.cwd(), "tests", ".tmp-whatsapp-coexistence.db");
const tenantId = "tenant-coex";
const phoneNumberId = "100000000000001";
const wabaId = "200000000000001";
const businessPhone = "966500000000";
const secret = "test-coex-secret";
const spies = vi.hoisted(() => ({ bot: vi.fn(), automations: vi.fn() }));
vi.mock("../lib/bot-engine", () => ({ runWhatsAppBot: spies.bot, runChannelBot: spies.bot, startTemplateCatalog: vi.fn(), shouldStartConversationClosed: vi.fn(async () => false) }));
vi.mock("../lib/automation-engine", () => ({ runInboundMessageAutomations: spies.automations }));

const graphCalls: string[] = [];
let acceptSync = true;

beforeAll(async () => {
  if (existsSync(dbPath)) unlinkSync(dbPath);
  vi.stubEnv("DATABASE_URL", `file:${dbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("WHATSAPP_META_APP_SECRET", secret);
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-coex-encryption-key");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    graphCalls.push(`${init?.method ?? "GET"} ${url} ${typeof init?.body === "string" ? init.body : ""}`);
    if (url.includes("is_on_biz_app") && url.includes("/phone_numbers")) return Response.json({ data: [{ id: "999", is_on_biz_app: false }, { id: phoneNumberId, is_on_biz_app: true, display_phone_number: "+966 50 000 0000", verified_name: "متجر" }] });
    if (url.includes("is_on_biz_app")) return Response.json({ is_on_biz_app: true });
    if (url.includes("/smb_app_data")) return acceptSync ? Response.json({ request_id: "req" }) : Response.json({ error: { code: 1, message: "later" } }, { status: 400 });
    return Response.json({});
  }));
  const { ensureSchema } = await import("../lib/database");
  const { prisma } = await import("../lib/prisma");
  const { encryptSecret } = await import("../lib/secret-storage");
  await ensureSchema();
  await prisma.integrationSetting.create({ data: {
    id: "integration-coex", tenantId, provider: "whatsapp_cloud", status: "connected",
    businessName: "", wabaName: "", phoneNumber: "+966500000000", phoneNumberId, wabaId,
    appId: "", configId: "", verifyToken: "", accessToken: encryptSecret("test-token"),
    webhookUrl: "/api/meta/webhook", updatedAt: new Date().toISOString()
  } });
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(dbPath + suffix)) unlinkSync(dbPath + suffix);
});

async function deliver(field: string, value: Record<string, unknown>) {
  const { POST } = await import("../app/api/meta/webhook/route");
  const metadata = field === "account_update" ? {} : { metadata: { phone_number_id: phoneNumberId, display_phone_number: businessPhone } };
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: wabaId, changes: [{ field, value: { messaging_product: "whatsapp", ...metadata, ...value } }] }] });
  const response = await POST(new NextRequest("http://localhost/api/meta/webhook", { method: "POST", body, headers: { "Content-Type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` } }));
  expect(response.status).toBe(200);
}

const seconds = (hoursAgo: number) => String(Math.floor((Date.now() - hoursAgo * 3_600_000) / 1000));
async function conversationOf(phone: string) {
  const { whatsappThreadIds } = await import("../lib/whatsapp-inbox");
  const { prisma } = await import("../lib/prisma");
  return prisma.conversation.findUnique({ where: { id: whatsappThreadIds(tenantId, phone).conversationId }, include: { customer: true, messages: { orderBy: { createdAt: "asc" } } } });
}

describe("a number kept in the WhatsApp Business app", () => {
  it("is found on the account, recorded, and asked for contacts then history - without ever being registered", async () => {
    const coex = await import("../lib/whatsapp-coexistence");
    const { ensureWhatsAppNumberRegistered, reRegisterWhatsAppNumber } = await import("../lib/whatsapp-registration");
    expect((await coex.findBusinessAppPhone(wabaId, "test-token"))?.id).toBe(phoneNumberId);
    await coex.startBusinessAppConnection({ tenantId, phoneNumberId, wabaId, accessToken: "test-token" });
    expect(graphCalls.filter((call) => call.includes("smb_app_data")).map((call) => /"sync_type":"(\w+)"/.exec(call)?.[1])).toEqual(["smb_app_state_sync", "history"]);
    expect((await ensureWhatsAppNumberRegistered({ tenantId, phoneNumberId, accessToken: "test-token" })).status).toBe("registered");
    expect((await reRegisterWhatsAppNumber({ tenantId, phoneNumberId, accessToken: "test-token" })).status).toBe("failed");
    expect(graphCalls.some((call) => call.includes("/register"))).toBe(false);
    expect(await coex.getCoexistenceState(tenantId, phoneNumberId)).toMatchObject({ historyStatus: "requested", contactsRequested: true, canRetrySync: false });
    expect(await coex.getCoexistenceState("someone-else", phoneNumberId)).toBeNull();
  });

  it("keeps phone contacts aside instead of creating customers", async () => {
    await deliver("smb_app_state_sync", { state_sync: [{ type: "contact", action: "add", contact: { full_name: "سارة العميلة", phone_number: "966511111111" } }] });
    const { prisma } = await import("../lib/prisma");
    expect(await prisma.customer.count({ where: { tenantId } })).toBe(0);
  });

  it("imports old chats quietly, once, using the saved name", async () => {
    const history = { history: [{ metadata: { phase: 0, chunk_order: 1, progress: 55 }, threads: [{ id: "966511111111", messages: [
      { id: "h1", from: "966511111111", timestamp: seconds(72), type: "text", text: { body: "كم السعر؟" } },
      { id: "h2", from: businessPhone, to: "966511111111", timestamp: seconds(71), type: "text", text: { body: "١٠٠ ريال" }, history_context: { status: "READ" } },
      { id: "h3", from: "966511111111", timestamp: seconds(70), type: "media_placeholder" }
    ] }] }] };
    await deliver("history", history);
    await deliver("history", history);
    const conversation = (await conversationOf("966511111111"))!;
    expect(conversation.messages.map((m) => [m.id, m.direction, m.deliveryStatus])).toEqual([["wa-h1", "in", ""], ["wa-h2", "out", "read"], ["wa-h3", "in", ""]]);
    expect([conversation.status, conversation.unread, conversation.windowExpired, conversation.customer.name]).toEqual(["closed", 0, 1, "سارة العميلة"]);
    const coex = await import("../lib/whatsapp-coexistence");
    expect(await coex.getCoexistenceState(tenantId, phoneNumberId)).toMatchObject({ historyStatus: "receiving", historyProgress: 55, importedMessages: 3, contactsCount: 1 });
    expect(spies.bot).not.toHaveBeenCalled();
    expect(spies.automations).not.toHaveBeenCalled();
  });

  it("shows a reply written on the phone without bot, automations, or opening the 24-hour window", async () => {
    const echo = { message_echoes: [{ id: "e1", from: businessPhone, to: "966511111111", timestamp: seconds(0), type: "text", text: { body: "حياك" } }] };
    await deliver("smb_message_echoes", echo);
    await deliver("smb_message_echoes", echo);
    const conversation = (await conversationOf("966511111111"))!;
    const replies = conversation.messages.filter((m) => m.text === "حياك");
    expect(replies.map((m) => [m.direction, m.author])).toEqual([["out", "تطبيق واتساب"]]);
    expect([conversation.unread, conversation.windowExpired, conversation.customer.name]).toEqual([0, 1, "سارة العميلة"]);
    expect(spies.bot).not.toHaveBeenCalled();
    expect(spies.automations).not.toHaveBeenCalled();
  });

  it("records that the history was not shared", async () => {
    await deliver("history", { history: [{ errors: [{ code: 2593109 }] }] });
    const coex = await import("../lib/whatsapp-coexistence");
    expect((await coex.getCoexistenceState(tenantId, phoneNumberId))?.historyStatus).toBe("declined");
  });

  it("can ask again within a day when Meta did not accept the sync", async () => {
    const coex = await import("../lib/whatsapp-coexistence");
    acceptSync = false;
    await coex.startBusinessAppConnection({ tenantId, phoneNumberId, wabaId, accessToken: "test-token" });
    expect(await coex.getCoexistenceState(tenantId, phoneNumberId)).toMatchObject({ historyStatus: "failed", canRetrySync: true });
    expect((await coex.getCoexistenceState(tenantId, phoneNumberId, new Date(Date.now() + 25 * 3_600_000)))?.canRetrySync).toBe(false);
    acceptSync = true;
    await coex.requestBusinessAppSync(tenantId, phoneNumberId, "test-token");
    expect(await coex.getCoexistenceState(tenantId, phoneNumberId)).toMatchObject({ historyStatus: "requested", contactsRequested: true, canRetrySync: false });
  });

  it("marks the channel as not connected when Linkly is removed from the phone", async () => {
    await deliver("account_update", { event: "PARTNER_REMOVED", waba_info: { waba_id: wabaId }, disconnection_info: { reason: "ACCOUNT_DISCONNECTED" } });
    const { prisma } = await import("../lib/prisma");
    expect((await prisma.integrationSetting.findUniqueOrThrow({ where: { id: "integration-coex" } })).status).toBe("pending");
    const coex = await import("../lib/whatsapp-coexistence");
    expect((await coex.getCoexistenceState(tenantId, phoneNumberId))?.disconnectedAt).not.toBe("");
  });
});
