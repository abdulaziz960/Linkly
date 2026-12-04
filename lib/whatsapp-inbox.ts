import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { formatMessageTime } from "./time";
import { runInboundMessageAutomations } from "./automation-engine";
import { restartBotFlowIfClosed } from "./conversation-lifecycle";
import { shouldStartConversationClosed } from "./bot-engine";
import { maybeRecordRatingReply, sendRatingThanks } from "./conversation-rating";
import { firstChar, wellFormed } from "./first-char";

type StoreWhatsAppMessageInput = {
  phone: string;
  name?: string;
  text: string;
  direction: "in" | "out";
  tenantId?: string;
  messageId?: string;
  author?: string;
  receivedAt?: Date;
  attachment?: {
    type: "image" | "audio" | "video" | "sticker" | "document";
    url: string;
    name: string;
    mimeType?: string;
    metaMediaId?: string;
  };
  replyToMessageId?: string;
  /** Written by the business on its phone (WhatsApp Business app): it counts as an answer, but does not open Meta's 24-hour window. */
  fromBusinessApp?: boolean;
  // Explicit attribution for conversations created with no inbound customer
  // text to extract a [REF:id] marker from - e.g. a lead-ads webhook, where
  // the "click" was filling out a form inside Meta/TikTok/Snap rather than
  // following a tracked link. Only applied when the conversation is new,
  // same as the marker-based path below.
  attribution?: {
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    utmContent?: string;
    pageId?: string;
    linkId?: string;
    buttonId?: string;
    referrer?: string;
  };
};

/**
 * Digits only, in the international form WhatsApp (and every customer id,
 * thread id and lookup here) uses. Saudi numbers typed the local way -
 * 05xxxxxxxx or 5xxxxxxxx - become 9665xxxxxxxx, and a 00 international
 * prefix is dropped, so one person is one customer and one thread whether
 * they arrive through a form, an import, the dashboard or a WhatsApp message.
 */
export function normalizeWhatsAppPhone(phone: string) {
  let digits = phone.replace(/[^\d]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^05\d{8}$/.test(digits)) return `966${digits.slice(1)}`;
  if (/^5\d{8}$/.test(digits)) return `966${digits}`;
  return digits;
}

function getCustomerName(phone: string, name?: string) {
  const cleanName = name?.trim();
  return cleanName ? wellFormed(cleanName) : `عميل ${phone.slice(-4) || "واتساب"}`;
}

function getCustomerInitial(name: string, phone: string) {
  return firstChar(name.trim()) || phone.slice(-1) || "ع";
}

// The WhatsApp CTA on the marketing site appends an invisible marker to the
// pre-filled click-to-chat text (see app/WhatsAppCta.tsx) so the customer's
// first message carries which LinkClick it came from, without the marker
// being visible in their message. Strip it out before the text is ever
// stored/displayed, and hand back the click id so the caller can attribute
// the new conversation to it.
const attributionMarkerPattern = /\n?​?\[REF:([A-Za-z0-9_-]+)\]\s*$/;

function extractAttributionMarker(text: string): { cleanText: string; linkClickId: string | null } {
  const match = text.match(attributionMarkerPattern);
  if (!match) return { cleanText: text, linkClickId: null };
  return { cleanText: text.slice(0, match.index).trimEnd(), linkClickId: match[1] };
}

/**
 * The customer and conversation ids of a phone's WhatsApp thread. Every path that creates a conversation for a
 * phone (WhatsApp messages, lead forms, the leads API) uses these, so one person is one thread.
 */
export function whatsappThreadIds(tenantId: string, phoneDigits: string): { customerId: string; conversationId: string } {
  const prefix = tenantId === "tenant-demo" ? "" : `${tenantId}-`;
  return { customerId: `${prefix}wa-${phoneDigits}`, conversationId: `${prefix}conv-${phoneDigits}` };
}

export async function storeWhatsAppMessage(input: StoreWhatsAppMessageInput) {
  await ensureSchema();

  const activityAt = (input.receivedAt ?? new Date()).toISOString();
  const phone = normalizeWhatsAppPhone(input.phone);
  const tenantId = input.tenantId || "tenant-demo";
  const name = getCustomerName(phone, input.name);
  const scopedPrefix = tenantId === "tenant-demo" ? "" : `${tenantId}-`;
  const customerId = `${scopedPrefix}wa-${phone}`;
  const conversationId = `${scopedPrefix}conv-${phone}`;
  const messageId = input.messageId ? `wa-${input.messageId}` : `wa-${input.direction}-${phone}-${Date.now()}`;
  const startClosed = await shouldStartConversationClosed(tenantId, "whatsapp");
  const { cleanText: rawCleanText, linkClickId } = input.direction === "in" ? extractAttributionMarker(input.text) : { cleanText: input.text, linkClickId: null };
  const cleanText = wellFormed(rawCleanText);
  const linkClick = linkClickId
    ? await prisma.linkClick.findFirst({ where: { id: linkClickId, tenantId, matchedConversationId: "" } })
    : null;
  const ratingRecorded = input.direction === "in" ? await maybeRecordRatingReply(conversationId, cleanText) : false;

  return prisma.$transaction(async (tx) => {
    const existingConversation = await tx.conversation.findUnique({ where: { id: conversationId }, select: { id: true } });
    const claimedLinkClick = !existingConversation && linkClick && (await tx.linkClick.updateMany({
      where: { id: linkClick.id, tenantId, matchedConversationId: "" },
      data: { matchedConversationId: conversationId }
    })).count === 1 ? linkClick : null;

    const attribution = {
      attrPageId: input.attribution?.pageId ?? claimedLinkClick?.pageId ?? "",
      attrLinkId: input.attribution?.linkId ?? claimedLinkClick?.linkId ?? "",
      attrButtonId: input.attribution?.buttonId ?? claimedLinkClick?.buttonId ?? "",
      attrReferrer: input.attribution?.referrer ?? claimedLinkClick?.referrer ?? "",
      attrUtmSource: input.attribution?.utmSource ?? claimedLinkClick?.utmSource ?? "",
      attrUtmMedium: input.attribution?.utmMedium ?? claimedLinkClick?.utmMedium ?? "",
      attrUtmCampaign: input.attribution?.utmCampaign ?? claimedLinkClick?.utmCampaign ?? "",
      attrUtmContent: input.attribution?.utmContent ?? claimedLinkClick?.utmContent ?? ""
    };

    await tx.customer.upsert({
      where: { id: customerId },
      // Without a name of its own (a message the business sent) the customer keeps the one already known.
      update: input.name?.trim() ? { name, phone, initial: getCustomerInitial(name, phone), tenantId } : { phone, tenantId },
      create: {
        id: customerId,
        name,
        phone,
        initial: getCustomerInitial(name, phone),
        tenantId,
        ...attribution
      }
    });

    await tx.conversation.upsert({
      where: { id: conversationId },
      update: {},
      create: {
        id: conversationId,
        customerId,
        channel: "whatsapp",
        lastMessage: cleanText,
        status: startClosed ? "closed" : "unassigned",
        assignee: "بدون موظف",
        unread: 0,
        windowExpired: 0,
        lastActivityAt: activityAt,
        tenantId,
        // Only takes effect if this is a genuinely new row - upsert()
        // ignores `create` entirely when the conversation already exists,
        // so a phone's second-ever message can never overwrite attribution
        // recorded on its first.
        ...attribution
      }
    });

    // Meta retries webhook delivery whenever our response is slow (e.g. a
    // cold serverless start), so the same inbound message can arrive more
    // than once. The message id is stable across retries, so treat an
    // already-stored message as a duplicate delivery and skip re-running
    // side effects (bot flow, automations, unread count) a second time.
    const existingMessage = await tx.message.findUnique({ where: { id: messageId } });
    if (existingMessage) {
      return { conversationId, message: existingMessage, isNew: false };
    }

    if (input.direction === "in" && !ratingRecorded) {
      await restartBotFlowIfClosed(tx, conversationId);
    }

    const replyToMessage = input.replyToMessageId
      ? await tx.message.findFirst({
          where: {
            OR: [
              { id: `wa-${input.replyToMessageId}` },
              { id: `wa-out-${input.replyToMessageId}` },
              { id: input.replyToMessageId }
            ]
          }
        })
      : null;

    const message = await tx.message.upsert({
      where: { id: messageId },
      update: {},
      create: {
        id: messageId,
        conversationId,
        direction: input.direction,
        text: cleanText,
        time: formatMessageTime(input.receivedAt ?? new Date()),
        createdAt: activityAt,
        author: input.author || "",
        attachmentType: input.attachment?.type ?? "",
        attachmentUrl: input.attachment?.url ?? "",
        attachmentName: input.attachment?.name ?? "",
        attachmentMime: input.attachment?.mimeType ?? "",
        metaMediaId: input.attachment?.metaMediaId ?? "",
        replyToMessageId: replyToMessage?.id ?? (input.replyToMessageId ? `wa-${input.replyToMessageId}` : ""),
        replyToText: replyToMessage?.text ?? "",
        replyToAuthor: replyToMessage
          ? replyToMessage.direction === "out"
            ? replyToMessage.author || "أنت"
            : name
          : ""
      }
    });

    await tx.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessage: cleanText,
        unread: input.direction === "in" ? { increment: 1 } : input.fromBusinessApp ? 0 : undefined,
        windowExpired: input.fromBusinessApp ? undefined : 0,
        // Someone answered from the phone: the bot stops waiting for the customer's choice.
        botWaitingNodeId: input.fromBusinessApp ? "" : undefined,
        lastActivityAt: activityAt
      }
    });

    return {
      conversationId,
      message,
      isNew: true
    };
  }).then(async (result) => {
    if (input.direction === "in" && result.isNew) {
      await runInboundMessageAutomations(result.conversationId, tenantId, cleanText);
    }
    if (ratingRecorded) {
      await sendRatingThanks(result.conversationId);
    }
    if (input.direction === "in" && result.isNew && input.attachment?.type === "audio") {
      await autoTranscribeVoiceMessage(tenantId, result.conversationId, result.message.id, input.attachment.url);
    }
    return result;
  });
}

/**
 * Adds a downloaded attachment to a message that was already stored without it. The webhook stores an
 * incoming media message at once (so it shows in the inbox right away) and downloads the file from Meta in
 * parallel; this fills the file in when it arrives. Audio is then transcribed, as it was when the file was
 * stored with the message.
 */
export async function attachWhatsAppMedia(input: {
  tenantId: string;
  conversationId: string;
  messageId: string;
  attachment: NonNullable<StoreWhatsAppMessageInput["attachment"]>;
}) {
  const updated = await prisma.message.updateMany({
    where: { id: input.messageId, attachmentUrl: "" },
    data: {
      attachmentType: input.attachment.type,
      attachmentUrl: input.attachment.url,
      attachmentName: input.attachment.name ?? "",
      attachmentMime: input.attachment.mimeType ?? "",
      metaMediaId: input.attachment.metaMediaId ?? ""
    }
  });
  if (updated.count > 0 && input.attachment.type === "audio") {
    await autoTranscribeVoiceMessage(input.tenantId, input.conversationId, input.messageId, input.attachment.url);
  }
  return updated.count > 0;
}

/**
 * Best-effort: transcribes a newly-arrived WhatsApp voice note immediately,
 * so the employee sees the text without pressing the manual "Transcribe to
 * text" button (app/dashboard/views/InboxView.tsx). Reuses the same
 * enable/plan/usage-limit gating as every other AI Copilot feature
 * (runWorkspaceTranscription) - a tenant with AI disabled simply gets no
 * auto-transcript, same as before this existed, and can still transcribe on
 * demand via the button.
 */
async function autoTranscribeVoiceMessage(tenantId: string, conversationId: string, messageId: string, dataUrl: string) {
  const match = dataUrl.match(/^data:([^,]+);base64,(.+)$/);
  if (!match) return;
  try {
    const { runWorkspaceTranscription } = await import("./workspace-ai");
    const result = await runWorkspaceTranscription(tenantId, "system", conversationId, {
      base64: match[2],
      mimeType: match[1].replace(/\s+/g, "").split(";")[0],
      language: "ar"
    });
    if (result.transcript) {
      await prisma.message.update({ where: { id: messageId }, data: { transcript: result.transcript } });
    }
  } catch (error) {
    console.error(`Auto-transcription failed for message ${messageId}`, error);
  }
}
