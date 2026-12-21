import { CHAT_ATTACHMENT_FILE_FIELD, CHAT_ATTACHMENT_PAYLOAD_FIELD, chatAttachmentTooLargeMessage, isChatAttachmentTooLarge } from "./chat-attachment-limits";

/**
 * A message sent from the inbox arrives either as JSON (text, templates, and older clients that put the file in it as
 * a base64 data URL) or as multipart/form-data: the same JSON in a "payload" field and the file itself, as raw bytes,
 * in a "file" field. Raw bytes are a quarter smaller than base64 on the user's upload, which is the slow part on a phone.
 *
 * The file is turned back into a data URL here, so everything after the request (sending to WhatsApp, keeping the file
 * in the message row) works the same either way.
 */

type AttachmentFields = { type?: string; name?: string; dataUrl?: string; mimeType?: string };

export type ReadMessageRequest<B> = { ok: true; body: B } | { ok: false; error: string; status: number };

function isMultipart(request: Request) {
  return (request.headers.get("content-type") || "").toLowerCase().startsWith("multipart/form-data");
}

export async function readMessageRequest<B extends { attachment?: AttachmentFields }>(request: Request): Promise<ReadMessageRequest<B>> {
  if (!isMultipart(request)) return { ok: true, body: (await request.json()) as B };

  const form = await request.formData().catch(() => null);
  const rawPayload = form?.get(CHAT_ATTACHMENT_PAYLOAD_FIELD);
  if (!form || typeof rawPayload !== "string") return { ok: false, error: "طلب الإرسال غير صالح", status: 400 };
  let body: B;
  try {
    body = JSON.parse(rawPayload) as B;
  } catch {
    return { ok: false, error: "طلب الإرسال غير صالح", status: 400 };
  }

  const file = form.get(CHAT_ATTACHMENT_FILE_FIELD);
  if (!file || typeof file === "string") return { ok: true, body };

  const attachment = body.attachment ?? {};
  if (isChatAttachmentTooLarge(attachment.type, file.size)) return { ok: false, error: chatAttachmentTooLargeMessage(attachment.type), status: 413 };
  const mimeType = (attachment.mimeType || file.type || "application/octet-stream").replace(/\s+/g, "");
  const bytes = Buffer.from(await file.arrayBuffer());
  return {
    ok: true,
    body: {
      ...body,
      attachment: {
        ...attachment,
        name: attachment.name || file.name,
        mimeType,
        dataUrl: `data:${mimeType};base64,${bytes.toString("base64")}`
      }
    }
  };
}
