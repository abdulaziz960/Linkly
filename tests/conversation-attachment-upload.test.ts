import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const conversation = {
    id: "conv-966500000001",
    customerId: "customer-1",
    channel: "whatsapp",
    lastMessage: "",
    status: "unassigned",
    assignee: "بدون موظف",
    unread: 0,
    windowExpired: 0,
    lastActivityAt: "",
    tenantId: "tenant-1",
    customer: { id: "customer-1", name: "Nur Fragrance", phone: "966500000001", initial: "N", tenantId: "tenant-1" }
  };
  const created: Array<Record<string, unknown>> = [];
  const transaction = {
    message: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return data; }) },
    conversation: { update: vi.fn(async () => conversation) }
  };
  const uploads: Array<{ size: number; type: string; name: string }> = [];
  const graphFetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/media")) {
      const file = (init.body as FormData).get("file") as File;
      uploads.push({ size: file.size, type: file.type, name: file.name });
      return new Response(JSON.stringify({ id: "meta-media-1" }), { status: 200 });
    }
    return new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 });
  });
  return {
    conversation, created, transaction, uploads, graphFetch,
    prisma: {
      conversation: { findFirst: vi.fn(async () => conversation) },
      message: { findFirst: vi.fn(async () => null) },
      $transaction: vi.fn(async (callback: (tx: typeof transaction) => unknown) => callback(transaction))
    }
  };
});

vi.mock("../lib/auth", () => ({ getCurrentUser: vi.fn(async () => ({ id: "user-1", name: "Agent", role: "مالك الحساب", tenantId: "tenant-1" })) }));
vi.mock("../lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("../lib/permissions-server", () => ({ canAccessConversation: vi.fn(async () => true) }));
vi.mock("../lib/workspaces/acting", () => ({ actingUserForConversation: vi.fn(async (user: unknown) => user) }));
vi.mock("../lib/database", () => ({ getIntegrationSettings: vi.fn(async () => ({ phoneNumberId: "pn-1", accessToken: "token-1" })) }));
vi.mock("../lib/whatsapp-send", () => ({ isWhatsAppReplyWindowExpired: vi.fn(async () => false), sendWhatsAppTemplateMessage: vi.fn() }));
vi.mock("../lib/demo-mode", () => ({ graphFetch: mocks.graphFetch }));

import { POST } from "../app/api/conversations/[id]/messages/route";
import { CHAT_ATTACHMENT_FILE_FIELD, CHAT_ATTACHMENT_PAYLOAD_FIELD } from "../lib/chat-attachment-limits";
import { attachmentFormData, dataUrlToBlob } from "../app/dashboard/attachment-upload";

const MB = 1024 * 1024;
const pdfBytes = (size: number) => { const bytes = new Uint8Array(size); bytes.set(new TextEncoder().encode("%PDF-1.4\n")); return bytes; };

function send(form: FormData) {
  const request = new NextRequest(`http://localhost/api/conversations/${mocks.conversation.id}/messages`, { method: "POST", body: form });
  return POST(request, { params: Promise.resolve({ id: mocks.conversation.id }) });
}

describe("sending a chat attachment as raw bytes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.created.length = 0;
    mocks.uploads.length = 0;
  });

  it("sends an 11 MB PDF to WhatsApp, keeps it in the message, and answers with its address, not its bytes", async () => {
    const size = Math.round(11.4 * MB);
    const form = attachmentFormData(
      { direction: "out", text: "", attachment: { type: "document", name: "الملف التعريفي.pdf", mimeType: "application/pdf" } },
      new Blob([pdfBytes(size)], { type: "application/pdf" }),
      "الملف التعريفي.pdf"
    );
    const response = await send(form);
    const text = await response.text();
    expect(response.status).toBe(200);
    // The answer used to echo the whole file back to the phone.
    expect(text.length).toBeLessThan(5000);
    const payload = JSON.parse(text);
    expect(payload.data.attachmentUrl).toBe(`/api/conversations/${mocks.conversation.id}/messages/wa-out-wamid.1/attachment`);
    expect(mocks.uploads).toEqual([{ size, type: "application/pdf", name: "الملف التعريفي.pdf" }]);
    // The file is still kept in the message row, as before: that is where the inbox shows it from and storage counts it.
    const stored = mocks.created[0];
    expect(stored.attachmentName).toBe("الملف التعريفي.pdf");
    expect(String(stored.attachmentUrl).startsWith("data:application/pdf;base64,")).toBe(true);
    expect(Buffer.from(String(stored.attachmentUrl).split(",")[1], "base64").length).toBe(size);
    expect(stored.metaMediaId).toBe("meta-media-1");
  });

  it("refuses a file over 20 MB before sending anything", async () => {
    const form = attachmentFormData(
      { direction: "out", text: "", attachment: { type: "document", name: "big.pdf", mimeType: "application/pdf" } },
      new Blob([pdfBytes(20 * MB + 1)], { type: "application/pdf" }),
      "big.pdf"
    );
    const response = await send(form);
    expect(response.status).toBe(413);
    expect((await response.json()).error).toContain("20 ميجابايت");
    expect(mocks.graphFetch).not.toHaveBeenCalled();
  });

  it("answers a form without the message part with a clear error", async () => {
    const form = new FormData();
    form.set(CHAT_ATTACHMENT_FILE_FIELD, new Blob([pdfBytes(10)]), "a.pdf");
    const response = await send(form);
    expect(response.status).toBe(400);
    form.set(CHAT_ATTACHMENT_PAYLOAD_FIELD, "{not json");
    expect((await send(form)).status).toBe(400);
  });

  it("turns the review card's data URL back into the same bytes", async () => {
    const bytes = pdfBytes(3000);
    const blob = dataUrlToBlob(`data:application/pdf;base64,${Buffer.from(bytes).toString("base64")}`);
    expect(blob?.type).toBe("application/pdf");
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(bytes);
    expect(dataUrlToBlob("not a data url")).toBeNull();
  });
});
