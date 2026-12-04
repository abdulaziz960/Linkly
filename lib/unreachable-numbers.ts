import { prisma } from "./prisma";
import { classifyFailure } from "./campaign-metrics";
import { normalizePhoneDigits } from "./phone-validation";

/**
 * WhatsApp's Cloud API cannot be asked whether a number is on WhatsApp. What this workspace does know is how its own
 * earlier campaigns ended: a number whose last answer was "undeliverable / not on WhatsApp", with nothing delivered to
 * it and nothing received from it since, would only be paid for again.
 */
export type UnreachableNumber = { phone: string; name: string; failedAt: string };

const CHUNK = 500;

export async function findNumbersNotOnWhatsApp(tenantId: string, recipients: Array<{ phone: string; name?: string }>): Promise<UnreachableNumber[]> {
  const wanted = new Map<string, string>();
  for (const recipient of recipients) {
    const phone = normalizePhoneDigits(recipient.phone);
    if (phone && !wanted.has(phone)) wanted.set(phone, recipient.name?.trim() || "");
  }
  const phones = [...wanted.keys()];
  const found: UnreachableNumber[] = [];
  for (let index = 0; index < phones.length; index += CHUNK) {
    const forms = phones.slice(index, index + CHUNK).flatMap((phone) => [phone, `+${phone}`]);
    const rows = await prisma.campaignRecipient.findMany({
      where: { tenantId, phone: { in: forms }, OR: [{ error: { not: "" } }, { deliveryError: { not: "" } }, { deliveredAt: { not: "" } }, { readAt: { not: "" } }] },
      orderBy: { createdAt: "desc" },
      select: { phone: true, error: true, deliveryError: true, deliveredAt: true, readAt: true, createdAt: true }
    });
    // The newest row that says something either way decides; other failures (balance, limits) say nothing about the number.
    const verdict = new Map<string, string>();
    for (const row of rows) {
      const phone = normalizePhoneDigits(row.phone);
      if (verdict.has(phone)) continue;
      if (row.deliveredAt || row.readAt) verdict.set(phone, "");
      else if (classifyFailure(row.deliveryError || row.error) === "unregistered") verdict.set(phone, row.createdAt);
    }
    const failed = [...verdict].filter(([, failedAt]) => failedAt);
    if (!failed.length) continue;
    // A customer who has written since is plainly on WhatsApp.
    const heard = await prisma.conversation.findMany({
      where: { tenantId, channel: "whatsapp", customer: { phone: { in: failed.flatMap(([phone]) => [phone, `+${phone}`]) } } },
      select: { customer: { select: { phone: true } }, messages: { where: { direction: "in" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } }
    });
    const lastHeard = new Map<string, string>();
    for (const conversation of heard) {
      const phone = normalizePhoneDigits(conversation.customer.phone);
      const at = conversation.messages[0]?.createdAt || "";
      if (at > (lastHeard.get(phone) || "")) lastHeard.set(phone, at);
    }
    for (const [phone, failedAt] of failed) {
      if ((lastHeard.get(phone) || "") > failedAt) continue;
      found.push({ phone, name: wanted.get(phone) || "", failedAt });
    }
  }
  return found;
}

/** Splits an audience into those to send to and those known not to be on WhatsApp. */
export async function excludeNumbersNotOnWhatsApp<T extends { phone: string; name?: string }>(tenantId: string, recipients: T[]): Promise<{ recipients: T[]; excluded: number }> {
  const known = new Set((await findNumbersNotOnWhatsApp(tenantId, recipients)).map((item) => item.phone));
  if (!known.size) return { recipients, excluded: 0 };
  const kept = recipients.filter((recipient) => !known.has(normalizePhoneDigits(recipient.phone)));
  return { recipients: kept, excluded: recipients.length - kept.length };
}
