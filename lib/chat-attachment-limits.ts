/**
 * How large a file sent from the inbox chat may be. Shared by the dashboard, which refuses a file before reading it,
 * and by the send route, which checks again.
 *
 * The file travels as a base64 data URL inside one JSON request, about 4/3 of its size. Cloud Run refuses an HTTP/1
 * request over 32 MB, so 20 MB (about 27 MB of base64) is the most that fits with room to spare.
 * WhatsApp's own limits are lower for images (5 MB) and audio (16 MB); a document may be up to 100 MB there.
 */

export type ChatAttachmentType = "image" | "audio" | "document";

const MB = 1024 * 1024;

export const CHAT_ATTACHMENT_MAX_BYTES = 20 * MB;

/** A file sent as multipart/form-data: the message as JSON in one field, the file's raw bytes in the other. */
export const CHAT_ATTACHMENT_PAYLOAD_FIELD = "payload";
export const CHAT_ATTACHMENT_FILE_FIELD = "file";

const MAX_BYTES_BY_TYPE: Record<ChatAttachmentType, number> = {
  image: 5 * MB,
  audio: 16 * MB,
  document: CHAT_ATTACHMENT_MAX_BYTES
};

export function chatAttachmentMaxBytes(type: string | undefined): number {
  return MAX_BYTES_BY_TYPE[type as ChatAttachmentType] ?? CHAT_ATTACHMENT_MAX_BYTES;
}

/** The longest data URL a file of `maxBytes` can make: its base64, plus room for the "data:<mime>;base64," prefix. */
export function chatAttachmentMaxDataUrlLength(maxBytes: number): number {
  return Math.ceil(maxBytes / 3) * 4 + 512;
}

export function chatAttachmentMaxMb(type: string | undefined): number {
  return Math.round(chatAttachmentMaxBytes(type) / MB);
}

export function chatAttachmentTooLargeMessage(type: string | undefined, language: "ar" | "en" = "ar"): string {
  const mb = chatAttachmentMaxMb(type);
  return language === "en"
    ? `The attachment is larger than allowed. The limit is ${mb} MB.`
    : `حجم المرفق أكبر من الحد المسموح (${mb} ميجابايت).`;
}

export function isChatAttachmentTooLarge(type: string | undefined, bytes: number): boolean {
  return bytes > chatAttachmentMaxBytes(type);
}
