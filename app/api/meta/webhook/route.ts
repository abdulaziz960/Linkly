/* eslint-disable @typescript-eslint/no-explicit-any -- Provider webhook payloads are polymorphic and validated at each access boundary. */
import { markCampaignDeliveryFailed, reverseCampaignRefund } from "../../../../lib/campaign-refunds";
import { describeWhatsAppMessage } from "../../../../lib/whatsapp-inbound-text";
import { NextRequest, NextResponse } from "next/server";
import { convertAudioToMp3 } from "../../../../lib/audio-conversion";
import { getIntegrationSettings } from "../../../../lib/database";
import { storeFacebookMessage } from "../../../../lib/facebook-inbox";
import { captureLinkAdSource } from "../../../../lib/wa-links";
import { handleOrderInquiry } from "../../../../lib/store-engine";
import { handleLoyaltyInquiry } from "../../../../lib/loyalty-inquiry";
import { handleOrderRatingReply } from "../../../../lib/customer-care";
import { parseTableMessage, setTableChoice } from "../../../../lib/catalog-tables";
import { hasInstagramMessage, storeInstagramEcho, storeInstagramMessage } from "../../../../lib/instagram-inbox";
import { runWhatsAppBot, runChannelBot, startTemplateCatalog } from "../../../../lib/bot-engine";
import { captureAdSource } from "../../../../lib/ad-source";
import { isCatalogTemplateButton } from "../../../../lib/catalog-template";
import { attachWhatsAppMedia, storeWhatsAppMessage } from "../../../../lib/whatsapp-inbox";
import { BUSINESS_APP_AUTHOR, HISTORY_MEDIA_TEXT, handleBusinessAppContacts, handleBusinessAppHistory, handleBusinessAppRemoved } from "../../../../lib/whatsapp-coexistence";
import { handleMarketingOptOutKeyword } from "../../../../lib/marketing-optout";
import { handleMetaLeadgenEvent } from "../../../../lib/meta-leads";
import { prisma } from "../../../../lib/prisma";
import { markCampaignReply } from "../../../../lib/campaign-reply";
import { recordWhatsAppSendOutcome } from "../../../../lib/whatsapp-billing";
import { decryptSecret } from "../../../../lib/secret-storage";
import { verifyPrefixedHmac } from "../../../../lib/webhook-security";
import { whatsappStatusErrorText } from "../../../../lib/whatsapp-status-error";

export const runtime = "nodejs";

function verifyMetaSignature(rawBody: string, signature: string | null) {
  return verifyPrefixedHmac(rawBody, signature, [
    process.env.WHATSAPP_META_APP_SECRET,
    process.env.META_APP_SECRET,
    process.env.FACEBOOK_APP_SECRET,
    // The Lead Ads app ("Linkly Lead Ads") signs its leadgen events with its own secret.
    process.env.META_LEADS_APP_SECRET,
    // Instagram direct-login events are signed with the "Linkly int" app's
    // own Instagram-specific secret, a different Meta app from the other
    // three above.
    process.env.INSTAGRAM_APP_SECRET
  ], "hex");
}

type MetaAccount = { tenantId: string; accessToken: string; wabaId: string };

// A stored access token that no longer decrypts under the current
// encryption key (rotated/regenerated since it was saved) must not drop
// the inbound message entirely - the tenant/wabaId are still real and the
// message still needs to be stored; only auto-reply sending (which already
// treats a blank accessToken as "not configured") is affected.
function decryptStoredAccessToken(value: string) {
  try {
    return decryptSecret(value).trim();
  } catch (error) {
    console.error("Meta webhook: failed to decrypt stored access token", error);
    return "";
  }
}

async function resolveMetaAccount(provider: "instagram" | "facebook" | "meta_leads", accountId: string): Promise<MetaAccount | null> {
  if (!accountId) return null;

  const row = await prisma.integrationSetting.findFirst({ where: { provider, wabaId: accountId } });
  if (!row) return null;

  return { tenantId: row.tenantId, accessToken: decryptStoredAccessToken(row.accessToken), wabaId: row.wabaId };
}

async function resolveWhatsAppAccount(phoneNumberId: string): Promise<MetaAccount | null> {
  if (!phoneNumberId) return null;

  const row = await prisma.integrationSetting.findFirst({ where: { provider: "whatsapp_cloud", phoneNumberId } });
  if (!row) return null;

  return { tenantId: row.tenantId, accessToken: decryptStoredAccessToken(row.accessToken), wabaId: row.wabaId };
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");
  const settings = await getIntegrationSettings();
  // Secret Manager values (and manual copy/paste into env config) can pick
  // up a trailing newline or surrounding whitespace that a strict === never
  // matches against Meta's clean query param - trim both sides so a
  // whitespace-only mismatch doesn't look identical to a wrong token.
  const allowedTokens = [process.env.META_WEBHOOK_VERIFY_TOKEN, settings.verifyToken]
    .filter(Boolean)
    .map((value) => value!.trim());
  const trimmedToken = token?.trim();

  if (mode === "subscribe" && trimmedToken && allowedTokens.includes(trimmedToken) && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }

  return NextResponse.json({ error: "Webhook verification failed" }, { status: 403 });
}

function getMessageText(message: Record<string, any>) {
  return describeWhatsAppMessage(message).text;
}

function getInstagramText(message: Record<string, any>) {
  if (message.message?.text) return message.message.text;
  if (message.text) return message.text;
  if (message.value?.text) return message.value.text;
  if (message.postback?.title) return message.postback.title;
  if (Array.isArray(message.message?.attachments) && message.message.attachments.length) return "مرفق وارد من Instagram";
  return "رسالة واردة من Instagram";
}

function getFacebookText(message: Record<string, any>) {
  if (message.message?.text) return message.message.text;
  if (message.text) return message.text;
  if (message.postback?.title) return message.postback.title;
  if (Array.isArray(message.message?.attachments) && message.message.attachments.length) return "مرفق وارد من Facebook";
  return "رسالة واردة من Facebook";
}

function hasInstagramMessageContent(event: Record<string, any>) {
  return Boolean(
    event.message?.text ||
      event.text ||
      event.value?.text ||
      event.postback?.title ||
      (Array.isArray(event.message?.attachments) && event.message.attachments.length)
  );
}

type InstagramProfile = {
  name?: string;
  username?: string;
};

type InstagramCommentSource = {
  type: string;
  id?: string;
  url?: string;
  label?: string;
};

async function getInstagramSenderProfile(instagramUserId: string, accessToken: string): Promise<InstagramProfile | undefined> {
  if (!instagramUserId || !accessToken) return undefined;

  const fields = "username,name";
  const endpoints = [
    `https://graph.instagram.com/v22.0/${instagramUserId}`,
    `https://graph.facebook.com/v22.0/${instagramUserId}`
  ];

  for (const endpoint of endpoints) {
    const url = new URL(endpoint);
    url.searchParams.set("fields", fields);
    url.searchParams.set("access_token", accessToken);

    try {
      const response = await fetch(url);
      const payload = await response.json().catch(() => null);
      if (response.ok && payload) {
        return {
          name: typeof payload.name === "string" ? payload.name : undefined,
          username: typeof payload.username === "string" ? payload.username : undefined
        };
      }
      console.error("Instagram sender profile lookup returned an error", { endpoint, status: response.status, payload });
    } catch (error) {
      console.error("Instagram sender profile lookup failed", error);
    }
  }

  return undefined;
}

async function getInstagramMediaSource(media: Record<string, any> | undefined, accessToken: string): Promise<InstagramCommentSource | undefined> {
  const mediaId = String(media?.id || media?.media_id || "");
  const directUrl = typeof media?.permalink === "string" ? media.permalink : "";
  const directLabel = typeof media?.caption === "string" ? media.caption : "";

  if (!mediaId && !directUrl) return undefined;

  const source: InstagramCommentSource = {
    type: "instagram_post",
    id: mediaId || undefined,
    url: directUrl || undefined,
    label: directLabel ? `بوست: ${directLabel.slice(0, 70)}` : "البوست المرتبط بالتعليق"
  };

  if (source.url || !mediaId || !accessToken) return source;

  const endpoints = [
    `https://graph.instagram.com/v22.0/${mediaId}`,
    `https://graph.facebook.com/v22.0/${mediaId}`
  ];

  for (const endpoint of endpoints) {
    const url = new URL(endpoint);
    url.searchParams.set("fields", "permalink,caption,media_type");
    url.searchParams.set("access_token", accessToken);

    try {
      const response = await fetch(url);
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload) continue;

      const permalink = typeof payload.permalink === "string" ? payload.permalink : "";
      const caption = typeof payload.caption === "string" ? payload.caption : "";
      return {
        ...source,
        url: permalink || source.url,
        label: caption ? `بوست: ${caption.slice(0, 70)}` : source.label
      };
    } catch (error) {
      console.error("Instagram media lookup failed", error);
    }
  }

  return source;
}

async function getIncomingAttachment(message: Record<string, any>, accessToken: string) {
  const media = message.audio || message.image || message.video || message.sticker || message.document;
  const mediaId = media?.id;
  if (!mediaId || !accessToken) return undefined;

  const mediaResponse = await fetch(`https://graph.facebook.com/v22.0/${mediaId}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });
  const mediaPayload = await mediaResponse.json().catch(() => null);
  const mediaUrl = mediaPayload?.url;
  let mimeType = String(mediaPayload?.mime_type || media?.mime_type || (message.audio ? "audio/ogg" : message.video ? "video/mp4" : message.sticker ? "image/webp" : message.document ? "application/octet-stream" : "image/jpeg"))
    .replace(/\s+/g, "");
  if (message.audio && mimeType === "audio/ogg") {
    mimeType = "audio/ogg;codecs=opus";
  }
  if (!mediaResponse.ok || !mediaUrl) return undefined;

  const fileResponse = await fetch(mediaUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });
  if (!fileResponse.ok) return undefined;

  let buffer: Buffer<ArrayBufferLike> = Buffer.from(await fileResponse.arrayBuffer());
  if (message.audio) {
    try {
      const converted = await convertAudioToMp3(buffer, mimeType);
      buffer = converted.buffer;
      mimeType = converted.mimeType;
    } catch (error) {
      console.error("Incoming audio conversion failed", error);
    }
  }

  const extension = message.video
    ? mimeType.includes("3gpp") ? "3gp" : mimeType.includes("quicktime") ? "mov" : mimeType.includes("webm") ? "webm" : "mp4"
    : mimeType.includes("ogg")
    ? "ogg"
    : mimeType.includes("mpeg")
      ? "mp3"
      : mimeType.includes("mp4")
        ? "m4a"
        : mimeType.includes("png")
        ? "png"
        : mimeType.includes("webp")
          ? "webp"
          : message.document
            ? message.document.filename?.split(".").pop() || "bin"
            : "jpg";

  return {
    type: message.audio ? "audio" as const : message.video ? "video" as const : message.sticker ? "sticker" as const : message.document ? "document" as const : "image" as const,
    url: `data:${mimeType};base64,${buffer.toString("base64")}`,
    name: message.document?.filename || `${message.audio ? "voice" : message.video ? "video" : message.sticker ? "sticker" : "image"}-${mediaId}.${extension}`,
    mimeType,
    metaMediaId: mediaId
  };
}

/** Fills in the file of an imported old message. True when `message` is such a file (so it is nothing new). */
async function attachHistoryMedia(account: MetaAccount, message: Record<string, any>) {
  if (!message.id || !(message.audio || message.image || message.video || message.sticker || message.document)) return false;
  const old = await prisma.message.findFirst({ where: { id: `wa-${message.id}`, text: HISTORY_MEDIA_TEXT, conversation: { tenantId: account.tenantId } }, select: { conversationId: true, attachmentUrl: true } });
  if (!old) return false;
  if (!old.attachmentUrl) {
    const attachment = await getIncomingAttachment(message, account.accessToken).catch((error) => {
      console.error("Old media download failed", error);
      return undefined;
    });
    if (attachment) await attachWhatsAppMedia({ tenantId: account.tenantId, conversationId: old.conversationId, messageId: `wa-${message.id}`, attachment });
  }
  return true;
}

/** A message the business wrote in the WhatsApp Business app: shown as an answer, with no bot or automations. */
async function storeBusinessAppEcho(account: MetaAccount, echo: Record<string, any>) {
  if (!echo.id || !echo.to || echo.type === "revoke" || echo.type === "edit") return false;
  // Sent from Linkly itself: already saved.
  if (await prisma.message.findFirst({ where: { id: { in: [`wa-${echo.id}`, `wa-out-${echo.id}`] } }, select: { id: true } })) return false;
  const stored = await storeWhatsAppMessage({
    phone: String(echo.to),
    text: getMessageText(echo),
    direction: "out",
    tenantId: account.tenantId,
    messageId: echo.id,
    author: BUSINESS_APP_AUTHOR,
    fromBusinessApp: true,
    receivedAt: echo.timestamp ? new Date(Number(echo.timestamp) * 1000) : undefined,
    replyToMessageId: echo.context?.id
  });
  if (!stored.isNew) return false;
  const attachment = await getIncomingAttachment(echo, account.accessToken).catch((error) => {
    console.error("Business app media download failed", error);
    return undefined;
  });
  if (attachment) await attachWhatsAppMedia({ tenantId: account.tenantId, conversationId: stored.conversationId, messageId: stored.message.id, attachment });
  return true;
}

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  if (!verifyMetaSignature(rawBody, request.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }
  const payload = JSON.parse(rawBody || "{}");
  const savedMessages: string[] = [];
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  const accountCache = new Map<string, MetaAccount | null>();

  async function lookupMetaAccount(provider: "instagram" | "facebook" | "meta_leads", accountId: string) {
    const cacheKey = `${provider}:${accountId}`;
    if (accountCache.has(cacheKey)) return accountCache.get(cacheKey) ?? null;
    const account = await resolveMetaAccount(provider, accountId);
    accountCache.set(cacheKey, account);
    return account;
  }

  async function lookupWhatsAppAccount(phoneNumberId: string) {
    const cacheKey = `whatsapp:${phoneNumberId}`;
    if (accountCache.has(cacheKey)) return accountCache.get(cacheKey) ?? null;
    const account = await resolveWhatsAppAccount(phoneNumberId);
    accountCache.set(cacheKey, account);
    return account;
  }

  for (const entry of entries) {
    const instagramMessaging = Array.isArray(entry.messaging) ? entry.messaging : [];
    for (const event of instagramMessaging) {
      const senderId = event.sender?.id;
      if (!senderId) continue;
      const recipientId = String(event.recipient?.id || entry.id || "");

      // A reply written in the Instagram app: the sender is the connected account and the recipient is the customer.
      if (event.message?.is_echo === true && !event.message?.is_deleted && event.message?.mid && hasInstagramMessageContent(event)) {
        const account = await lookupMetaAccount("instagram", String(senderId));
        if (account) {
          if (recipientId && recipientId !== account.wabaId && !(await hasInstagramMessage(event.message.mid))) {
            const profile = await getInstagramSenderProfile(recipientId, account.accessToken);
            const stored = await storeInstagramEcho({
              recipientId,
              name: profile?.username || profile?.name,
              text: event.message.text || "مرفق مُرسل من Instagram",
              tenantId: account.tenantId,
              messageId: event.message.mid,
              receivedAt: event.timestamp ? new Date(Number(event.timestamp)) : undefined,
              replyToMessageId: event.message.reply_to?.mid
            });
            if (stored) savedMessages.push(event.message.mid);
          }
          continue;
        }
      }
      const facebookAccount = await lookupMetaAccount("facebook", recipientId);

      if (facebookAccount) {
        const isEchoMessage = event.message?.is_echo === true || event.message?.is_deleted === true;
        if (senderId === facebookAccount.wabaId || isEchoMessage || !hasInstagramMessageContent(event)) {
          continue;
        }

        const storedFacebook = await storeFacebookMessage({
          facebookUserId: senderId,
          text: getFacebookText(event),
          direction: "in",
          tenantId: facebookAccount.tenantId,
          messageId: event.message?.mid || event.postback?.mid,
          receivedAt: event.timestamp ? new Date(Number(event.timestamp)) : undefined,
          replyToMessageId: event.message?.reply_to?.mid || event.reply_to?.mid || event.reply_to?.id
        });
        await runChannelBot("facebook", {
          tenantId: facebookAccount.tenantId,
          conversationId: storedFacebook.conversationId,
          recipientId: senderId,
          incomingText: getFacebookText(event)
        });
        savedMessages.push(event.message?.mid || senderId);
        continue;
      }

      const instagramAccount = await lookupMetaAccount("instagram", recipientId);
      if (!instagramAccount) continue;

      const isEchoMessage = event.message?.is_echo === true || event.message?.is_deleted === true;
      if (senderId === instagramAccount.wabaId || isEchoMessage || !hasInstagramMessageContent(event)) {
        continue;
      }

      const text = getInstagramText(event);
      const profile = await getInstagramSenderProfile(senderId, instagramAccount.accessToken);
      const storedInstagram = await storeInstagramMessage({
        instagramUserId: senderId,
        name: profile?.username || profile?.name,
        text,
        direction: "in",
        tenantId: instagramAccount.tenantId,
        messageId: event.message?.mid || event.postback?.mid,
        receivedAt: event.timestamp ? new Date(Number(event.timestamp)) : undefined,
        replyToMessageId: event.message?.reply_to?.mid || event.reply_to?.mid || event.reply_to?.id
      });
      await runChannelBot("instagram", {
        tenantId: instagramAccount.tenantId,
        conversationId: storedInstagram.conversationId,
        recipientId: senderId,
        incomingText: text
      });
      savedMessages.push(event.message?.mid || senderId);
    }

    const changes = Array.isArray(entry.changes) ? entry.changes : [];

    for (const change of changes) {
      const value = change.value || {};

      if (change.field === "leadgen" && value.leadgen_id) {
        const leadsAccount = await lookupMetaAccount("meta_leads", String(value.page_id || entry.id || ""));
        if (leadsAccount) {
          await handleMetaLeadgenEvent(leadsAccount.tenantId, leadsAccount.accessToken, String(value.leadgen_id));
          savedMessages.push(String(value.leadgen_id));
        }
        continue;
      }

      if (change.field === "comments" || value.media || value.comment_id || value.from?.id) {
        const instagramUserId = value.from?.id || value.user_id || value.sender_id || value.id;
        if (instagramUserId) {
          const instagramAccount = await lookupMetaAccount("instagram", String(entry.id || ""));
          if (!instagramAccount) continue;
          if (instagramUserId === instagramAccount.wabaId) continue;
          const text = value.text || value.message || "تعليق وارد من Instagram";
          const fallbackName = value.from?.username || value.from?.name;
          const profile = fallbackName ? undefined : await getInstagramSenderProfile(instagramUserId, instagramAccount.accessToken);
          const source = await getInstagramMediaSource(value.media, instagramAccount.accessToken);
          await storeInstagramMessage({
            instagramUserId,
            name: fallbackName || profile?.username || profile?.name,
            text: `تعليق: ${text}`,
            direction: "in",
            tenantId: instagramAccount.tenantId,
            messageId: value.comment_id || value.id,
            receivedAt: value.created_time ? new Date(Number(value.created_time) * 1000) : undefined,
            source
          });
          savedMessages.push(value.comment_id || value.id || instagramUserId);
          continue;
        }
      }

      // The business removed Linkly from its WhatsApp Business app (this notice names the account, not a number).
      if (change.field === "account_update") {
        if (await handleBusinessAppRemoved(value)) savedMessages.push("business-app-removed");
        continue;
      }

      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      const messages = Array.isArray(value.messages) ? value.messages : [];
      const statuses = Array.isArray(value.statuses) ? value.statuses : [];
      const phoneNumberId = String(value.metadata?.phone_number_id || "");
      const whatsappAccount = phoneNumberId ? await lookupWhatsAppAccount(phoneNumberId) : null;

      if (!whatsappAccount) continue;

      // Numbers also used in the WhatsApp Business app: its contacts, its old chats, and what is written on the phone now.
      if (change.field === "smb_app_state_sync") {
        if (await handleBusinessAppContacts(whatsappAccount.tenantId, value)) savedMessages.push("business-app-contacts");
        continue;
      }
      if (change.field === "history") {
        if (await handleBusinessAppHistory(whatsappAccount.tenantId, phoneNumberId, value)) savedMessages.push("business-app-history");
        // The files of old media messages follow on the same field.
        for (const message of messages) await attachHistoryMedia(whatsappAccount, message);
        continue;
      }
      if (change.field === "smb_message_echoes") {
        for (const echo of Array.isArray(value.message_echoes) ? value.message_echoes : []) {
          if (await storeBusinessAppEcho(whatsappAccount, echo)) savedMessages.push(echo.id);
        }
        continue;
      }

      for (const status of statuses) {
        if (status.status === "failed" || status.errors?.length) {
          console.error("WhatsApp delivery status failed", {
            messageId: status.id,
            recipientId: status.recipient_id,
            status: status.status,
            errors: status.errors
          });
        }

        // Meta accepts the send and only reports the payment problem afterwards,
        // as a failed status (131042) - that is what turns the dashboard banner on.
        // A delivered message proves payment works again, which turns it off.
        if (status.status === "failed") {
          const errorCode = Number(status.errors?.[0]?.code);
          if (Number.isFinite(errorCode)) {
            await recordWhatsAppSendOutcome({ tenantId: whatsappAccount.tenantId, ok: false, hadIssueFlag: false, errorCode });
          }
        } else if (status.status === "delivered") {
          await recordWhatsAppSendOutcome({ tenantId: whatsappAccount.tenantId, ok: true, hadIssueFlag: true });
        }

        if (!status.id || !status.status) continue;
        try {
          await prisma.message.updateMany({
            where: {
              id: { in: [`wa-${status.id}`, `wa-out-${status.id}`] },
              conversation: { tenantId: whatsappAccount.tenantId }
            },
            data: {
              deliveryStatus: status.status,
              deliveryError: status.status === "failed" ? whatsappStatusErrorText(status.errors) : ""
            }
          });
        } catch (error) {
          console.error("Failed to persist WhatsApp delivery status", error);
        }

        // A delivered/read receipt overrides an earlier "failed" status for the same message
        // (statuses can arrive out of order), so the recipient is no longer reported as not received.
        if (status.status === "delivered" || status.status === "read") {
          try {
            await prisma.campaignRecipient.updateMany({
              where: { messageId: status.id, tenantId: whatsappAccount.tenantId, deliveryFailed: 1 },
              data: { deliveryFailed: 0, deliveryError: "" }
            });
          } catch (error) {
            console.error("Failed to clear campaign recipient delivery failure", error);
          }
          // Refunded because it had been reported as failed: it arrived after all.
          try {
            await reverseCampaignRefund(whatsappAccount.tenantId, status.id);
          } catch (error) {
            console.error("Failed to reverse a campaign credit refund", error);
          }
        }

        // The delivered receipt (a read receipt implies delivery) is the "delivered" step of the campaign funnel.
        if (status.status === "delivered" || status.status === "read") {
          try {
            await prisma.campaignRecipient.updateMany({
              where: { messageId: status.id, tenantId: whatsappAccount.tenantId, deliveredAt: "" },
              data: { deliveredAt: new Date().toISOString() }
            });
          } catch (error) {
            console.error("Failed to stamp campaign recipient delivered status", error);
          }
        }

        if (status.status === "read") {
          try {
            await prisma.campaignRecipient.updateMany({
              where: { messageId: status.id, tenantId: whatsappAccount.tenantId, readAt: "" },
              data: { readAt: new Date().toISOString() }
            });
          } catch (error) {
            console.error("Failed to stamp campaign recipient read status", error);
          }
        }

        // WhatsApp can accept a campaign send ("تم الإرسال") and only later
        // report it couldn't actually be delivered - most commonly because
        // the recipient has marketing/template messages turned off, or
        // blocked the business. Surfaced as its own "لم يستلم الرسالة"
        // engagement bucket (see lib/campaign-engagement.ts) instead of
        // silently vanishing from every campaign report.
        if (status.status === "failed") {
          try {
            // Also returns the message credit: Meta charges delivered messages only.
            await markCampaignDeliveryFailed(whatsappAccount.tenantId, status.id, whatsappStatusErrorText(status.errors), status.pricing?.billable === true);
          } catch (error) {
            console.error("Failed to stamp campaign recipient delivery failure", error);
          }
        }
      }

      for (const message of messages) {
        if (!message.from) continue;
        // The file of an old (imported) message is not a new message from the customer.
        if (await attachHistoryMedia(whatsappAccount, message)) continue;
        // A customer's message counts as a reply to the campaigns sent to them in the last 7 days.
        markCampaignReply(whatsappAccount.tenantId, String(message.from)).catch((error) => console.error("Campaign reply stamp failed", error));

        const contact = contacts.find((item: Record<string, any>) => item.wa_id === message.from);
        const text = getMessageText(message);
        // The file is downloaded from Meta (and a voice note converted) in parallel with everything else: the
        // message is stored and shown right away, and the file is attached to it when it arrives.
        const hasMedia = Boolean(message.audio || message.image || message.video || message.sticker || message.document);
        const attachmentPromise = hasMedia
          ? getIncomingAttachment(message, whatsappAccount.accessToken).catch((error) => {
              console.error("Incoming media download failed", error);
              return undefined;
            })
          : Promise.resolve(undefined);

        const stored = await storeWhatsAppMessage({
          phone: message.from,
          name: contact?.profile?.name,
          text,
          direction: "in",
          tenantId: whatsappAccount.tenantId,
          messageId: message.id,
          receivedAt: message.timestamp ? new Date(Number(message.timestamp) * 1000) : undefined,
          replyToMessageId: message.context?.id
        });
        const mediaTask = attachmentPromise.then(async (attachment) => {
          if (!attachment || !stored.isNew) return;
          await attachWhatsAppMedia({ tenantId: whatsappAccount.tenantId, conversationId: stored.conversationId, messageId: stored.message.id, attachment });
        }).catch((error) => console.error("Attaching incoming media failed", error));

        if (stored.isNew && !describeWhatsAppMessage(message).conversational) {
          // A type the Cloud API cannot show (a platform's verification code, a reaction...): stored with its label, no bot reply.
          console.warn("WhatsApp inbound message without a readable body", { type: message.type, errors: message.errors?.map((error: Record<string, any>) => error.code) });
          await mediaTask;
          savedMessages.push(message.id || message.from);
          continue;
        }

        if (stored.isNew) {
          // Which ad opened this conversation (Meta click-to-WhatsApp referral, or a TikTok click id).
          await captureAdSource({ tenantId: whatsappAccount.tenantId, conversationId: stored.conversationId, message });
          // A message that came through one of the workspace's WhatsApp tracking links (Snapchat / TikTok / Google ads).
          await captureLinkAdSource({ tenantId: whatsappAccount.tenantId, conversationId: stored.conversationId });
          const marketingCommandHandled = await handleMarketingOptOutKeyword({
            tenantId: whatsappAccount.tenantId,
            conversationId: stored.conversationId,
            phone: message.from,
            text
          });
          if (marketingCommandHandled) {
            await mediaTask;
            savedMessages.push(message.id || message.from);
            continue;
          }
          // A tap on a catalog template's button opens the dashboard catalog directly.
          if (message.button?.text && await isCatalogTemplateButton(whatsappAccount.tenantId, message.button.text)) {
            await startTemplateCatalog("whatsapp", { tenantId: whatsappAccount.tenantId, conversationId: stored.conversationId, recipientId: message.from });
            await mediaTask;
            savedMessages.push(message.id || message.from);
            continue;
          }
          // The QR on a table: the catalog opens and the order placed from it keeps the table number.
          const table = text && !message.interactive ? parseTableMessage(text) : 0;
          if (table) {
            await setTableChoice(whatsappAccount.tenantId, stored.conversationId, table);
            if (await startTemplateCatalog("whatsapp", { tenantId: whatsappAccount.tenantId, conversationId: stored.conversationId, recipientId: message.from })) {
              await mediaTask;
              savedMessages.push(message.id || message.from);
              continue;
            }
          }
          // A 1 to 5 answer to "how was your order?".
          if (text && !message.interactive && await handleOrderRatingReply({ tenantId: whatsappAccount.tenantId, conversationId: stored.conversationId, phone: message.from, text })) {
            await mediaTask;
            savedMessages.push(message.id || message.from);
            continue;
          }
          // A customer asking about their loyalty progress or reward gets it from the loyalty program, not the bot flow.
          if (text && !message.interactive && await handleLoyaltyInquiry({ tenantId: whatsappAccount.tenantId, conversationId: stored.conversationId, phone: message.from, text })) {
            savedMessages.push(message.id || message.from);
            continue;
          }
          // A customer asking where their order is gets the answer from the connected store (Salla), not the bot flow.
          if (text && !message.interactive && await handleOrderInquiry({ tenantId: whatsappAccount.tenantId, conversationId: stored.conversationId, phone: message.from, text })) {
            await mediaTask;
            savedMessages.push(message.id || message.from);
            continue;
          }
          await runWhatsAppBot({
            tenantId: whatsappAccount.tenantId,
            conversationId: stored.conversationId,
            phone: message.from,
            incomingText: text,
            // The id of the tapped list row / button - lets the catalog step
            // know exactly which product was chosen (the title alone is
            // truncated and can be ambiguous).
            replyId: message.interactive?.list_reply?.id || message.interactive?.button_reply?.id || undefined,
            // A shared WhatsApp location - drives the bot's nearest-branch step.
            location: message.location && Number.isFinite(Number(message.location.latitude)) && Number.isFinite(Number(message.location.longitude))
              ? { latitude: Number(message.location.latitude), longitude: Number(message.location.longitude) }
              : undefined
          });
        }

        await mediaTask;
        savedMessages.push(message.id || message.from);
      }
    }
  }

  return NextResponse.json({ received: true, saved: savedMessages.length });
}
