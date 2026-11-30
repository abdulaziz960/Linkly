import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { formatMessageTime } from "./time";

type SendWebsiteTextInput = {
  conversationId: string;
  text: string;
  author?: string;
};

// Two replies of one flow can leave in the same millisecond: the counter keeps their order, the random tail keeps
// their ids apart across server instances.
let sequence = 0;
const messageId = (at: number) => `bot-out-${at}-${String((sequence = (sequence + 1) % 1_000_000)).padStart(6, "0")}-${randomUUID().slice(0, 8)}`;

export async function sendWebsiteTextMessage(input: SendWebsiteTextInput) {
  const text = input.text.trim();
  if (!text) return { ok: false, skipped: true };

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.message.create({
      data: {
        id: messageId(now.getTime()),
        conversationId: input.conversationId,
        direction: "out",
        text,
        time: formatMessageTime(now),
        createdAt: now.toISOString(),
        author: input.author || "الرد الآلي"
      }
    });

    await tx.conversation.update({
      where: { id: input.conversationId },
      data: {
        lastMessage: text,
        lastActivityAt: now.toISOString()
      }
    });
  });

  return { ok: true };
}
