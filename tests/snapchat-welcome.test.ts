import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-snapchat-welcome.db");
const sendTemplate = vi.fn(async (..._args: unknown[]) => ({ ok: true as boolean, error: "", messageId: "" }));
let settings: { leadAdsEnabled: number; leadWelcomeTemplateName: string } = { leadAdsEnabled: 1, leadWelcomeTemplateName: "welcome_ar" };

vi.mock("../lib/campaign-engine", () => ({ sendWhatsAppTemplate: (...args: unknown[]) => sendTemplate(...args) }));
vi.mock("../lib/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/database")>()),
  getIntegrationSettings: vi.fn(async () => settings)
}));

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-integration-key-with-at-least-32-characters");
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});

beforeEach(() => {
  sendTemplate.mockClear();
  settings = { leadAdsEnabled: 1, leadWelcomeTemplateName: "welcome_ar" };
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

const answers = (phone: string) => [
  { question: "FULL_NAME", answer: "أحمد" },
  { question: "PHONE_NUMBER", answer: phone }
];

async function store(leadId: string, phone: string) {
  const { storeSnapchatLead } = await import("../lib/snapchat-inbox");
  return storeSnapchatLead({ tenantId: "ten-snap", adAccountId: "acc", formId: "f1", formName: "نموذج", leadId, answers: answers(phone) });
}

describe("Snapchat lead welcome on WhatsApp", () => {
  it("stores the welcome under WhatsApp's own message id, so a later delivery failure shows on it", async () => {
    sendTemplate.mockResolvedValueOnce({ ok: true, error: "", messageId: "wamid.SN1" });
    await store("L-NEW-0009", "0500000119");
    const { prisma } = await import("../lib/prisma");
    expect(await prisma.message.findUnique({ where: { id: "wa-wamid.SN1" } })).toMatchObject({ direction: "out", author: "نظام" });
  });

  it("sends the welcome template once for a new lead and notes it in the conversation", async () => {
    const result = await store("L-NEW-0001", "0500000111");
    expect(sendTemplate).toHaveBeenCalledTimes(1);
    expect(sendTemplate.mock.calls[0].slice(0, 5)).toEqual(["ten-snap", "966500000111", "welcome_ar", "ar", "أحمد"]);

    const { prisma } = await import("../lib/prisma");
    const note = await prisma.message.findFirst({ where: { conversationId: result.conversationId, direction: "out" } });
    expect(note?.text).toContain("أُرسلت رسالة ترحيب");

    // The same lead arriving again (webhook + cron) must not welcome twice.
    await store("L-NEW-0001", "0500000111");
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it("greets by the customer's name, and never by the placeholder name when the form has none", async () => {
    const { storeSnapchatLead } = await import("../lib/snapchat-inbox");
    await storeSnapchatLead({ tenantId: "ten-snap", adAccountId: "acc", formId: "f1", formName: "نموذج", leadId: "L-NONAME-0006", answers: [{ question: "PHONE_NUMBER", answer: "0500000666" }] });
    expect(sendTemplate).toHaveBeenCalledTimes(1);
    expect(sendTemplate.mock.calls[0][4]).toBe("");
    sendTemplate.mockClear();
    await store("L-NAME-0007", "0500000777");
    expect(sendTemplate.mock.calls[0][4]).toBe("أحمد");
  });

  it("turns local and international formats into a WhatsApp number", async () => {
    const { whatsappNumberFromForm } = await import("../lib/snapchat-inbox");
    expect(whatsappNumberFromForm("0500000111")).toBe("966500000111");
    expect(whatsappNumberFromForm("500000111")).toBe("966500000111");
    expect(whatsappNumberFromForm("+966 50 000 0111")).toBe("966500000111");
    expect(whatsappNumberFromForm("00966500000111")).toBe("966500000111");
    expect(whatsappNumberFromForm("12345")).toBe("");
    expect(whatsappNumberFromForm("abc")).toBe("");
  });

  it("does nothing when the welcome is off or has no template", async () => {
    settings = { leadAdsEnabled: 0, leadWelcomeTemplateName: "welcome_ar" };
    await store("L-OFF-0002", "0500000222");
    settings = { leadAdsEnabled: 1, leadWelcomeTemplateName: "" };
    await store("L-OFF-0003", "0500000333");
    expect(sendTemplate).not.toHaveBeenCalled();
  });

  it("records why it was not sent when the phone is unusable or WhatsApp rejects it", async () => {
    const { prisma } = await import("../lib/prisma");
    const bad = await store("L-BAD-0004", "abc");
    expect(sendTemplate).not.toHaveBeenCalled();
    expect((await prisma.message.findFirst({ where: { conversationId: bad.conversationId, direction: "out" } }))?.text).toContain("غير صالح");

    sendTemplate.mockResolvedValueOnce({ ok: false, messageId: "", error: "واتساب غير مربوط لهذا الحساب" });
    const rejected = await store("L-REJ-0005", "0500000555");
    expect((await prisma.message.findFirst({ where: { conversationId: rejected.conversationId, direction: "out" } }))?.text).toContain("تعذر إرسال");
  });
});

describe("Snapchat form leads carry their form as the ad source", () => {
  it("records the form on the conversation so the strip can show it", async () => {
    const { getAdSource } = await import("../lib/ad-source");
    const result = await store("L-SRC-0008", "0500000888");
    expect(await getAdSource("ten-snap", result.conversationId)).toMatchObject({ platform: "snapchat", adId: "f1", headline: "نموذج", matchedBy: "lead_form" });
  });
});

describe("the form is shown as readable lines", () => {
  it("labels the standard questions and keeps custom ones", async () => {
    const { summarizeAnswers, questionLabel } = await import("../lib/snapchat-inbox");
    expect(questionLabel("FULL_NAME")).toBe("الاسم");
    expect(questionLabel("PHONE_NUMBER")).toBe("رقم الجوال");
    expect(questionLabel("budget_range")).toBe("budget range");
    expect(summarizeAnswers("عرض الصيف", [
      { question: "FULL_NAME", answer: "هند" },
      { question: "PHONE_NUMBER", answer: "0500000654" },
      { question: "ميزانيتك", answer: "" }
    ])).toBe("📋 نموذج: عرض الصيف\n• الاسم: هند\n• رقم الجوال: 0500000654\n• ميزانيتك: —");
  });
});

describe("one person, one thread", () => {
  it("puts a Snapchat form lead into the phone's WhatsApp conversation, so a later message lands in it", async () => {
    const { prisma } = await import("../lib/prisma");
    const { storeWhatsAppMessage, whatsappThreadIds } = await import("../lib/whatsapp-inbox");
    const result = await store("L-MERGE-0009", "0500000909");
    const ids = whatsappThreadIds("ten-snap", "966500000909");
    expect(result.conversationId).toBe(ids.conversationId);
    const conversation = await prisma.conversation.findUnique({ where: { id: ids.conversationId } });
    expect(conversation?.channel).toBe("whatsapp");

    // The customer then writes on WhatsApp: same conversation, no second thread.
    const stored = await storeWhatsAppMessage({ phone: "966500000909", name: "أحمد", text: "هلا", direction: "in", tenantId: "ten-snap", messageId: "merge-1" });
    expect(stored.conversationId).toBe(ids.conversationId);
    expect(await prisma.conversation.count({ where: { tenantId: "ten-snap", customer: { phone: "966500000909" } } })).toBe(1);
  });

  it("keeps a lead with no usable phone as its own Snapchat conversation", async () => {
    const { prisma } = await import("../lib/prisma");
    const result = await store("L-NOPHONE-0010", "abc");
    const conversation = await prisma.conversation.findUnique({ where: { id: result.conversationId } });
    expect(conversation?.channel).toBe("snapchat");
  });
});
