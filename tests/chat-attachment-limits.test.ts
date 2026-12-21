import { describe, expect, it } from "vitest";
import {
  CHAT_ATTACHMENT_MAX_BYTES,
  chatAttachmentMaxBytes,
  chatAttachmentMaxDataUrlLength,
  chatAttachmentTooLargeMessage,
  isChatAttachmentTooLarge
} from "../lib/chat-attachment-limits";

const MB = 1024 * 1024;

describe("chat attachment limits", () => {
  it("allows documents up to 20 MB, so an 11.4 MB PDF goes", () => {
    expect(CHAT_ATTACHMENT_MAX_BYTES).toBe(20 * MB);
    expect(isChatAttachmentTooLarge("document", Math.round(11.4 * MB))).toBe(false);
    expect(isChatAttachmentTooLarge("document", 20 * MB)).toBe(false);
    expect(isChatAttachmentTooLarge("document", 20 * MB + 1)).toBe(true);
  });

  it("keeps WhatsApp's lower limits for images and audio", () => {
    expect(chatAttachmentMaxBytes("image")).toBe(5 * MB);
    expect(chatAttachmentMaxBytes("audio")).toBe(16 * MB);
    expect(chatAttachmentMaxBytes(undefined)).toBe(20 * MB);
  });

  it("fits the largest file's request under Cloud Run's 32 MB request limit", () => {
    const longestDataUrl = chatAttachmentMaxDataUrlLength(CHAT_ATTACHMENT_MAX_BYTES);
    const base64 = Buffer.alloc(CHAT_ATTACHMENT_MAX_BYTES).toString("base64");
    expect(longestDataUrl).toBeGreaterThanOrEqual(`data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${base64}`.length);
    // The JSON around it (text, the conversation snapshot) is small; leave it more than 3 MB.
    expect(longestDataUrl).toBeLessThan(29 * 1000 * 1000);
  });

  it("names the actual limit in the error", () => {
    expect(chatAttachmentTooLargeMessage("document")).toBe("حجم المرفق أكبر من الحد المسموح (20 ميجابايت).");
    expect(chatAttachmentTooLargeMessage("image", "en")).toContain("5 MB");
  });
});
