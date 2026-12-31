import { notLinkedinCustomer } from "./linkedin-data";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { normalizeWhatsAppPhone } from "./whatsapp-inbox";
import { engagementBucketFor, type EngagementBucket } from "./campaign-engagement";
import type { ParsedRecipient } from "./campaign-engine";

// engagementBucket is the trigger for campaign-engagement targeting -
// empty means the condition isn't applied at all. When set, sourceCampaignId
// optionally narrows to one campaign (empty = every campaign) and the two
// dates optionally narrow to recipients sent within that range (empty =
// unbounded on that side). All enforced together at the API layer.
export type SegmentCriteria = {
  tagNames: string[];
  inactiveDays: number;
  sourceCampaignId: string;
  engagementBucket: EngagementBucket | "";
  engagementDateFrom: string;
  engagementDateTo: string;
  engagementClickCount: number;
};

export type SegmentRecord = {
  id: string;
  name: string;
  tagNames: string[];
  inactiveDays: number;
  sourceCampaignId: string;
  engagementBucket: EngagementBucket | "";
  engagementDateFrom: string;
  engagementDateTo: string;
  engagementClickCount: number;
  createdAt: string;
  updatedAt: string;
};

const validEngagementBuckets = new Set(["notReceived", "notOpened", "opened", "clicked", "unsubscribed"]);

function parseTagNames(value: string): string[] {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

type SegmentRow = { id: string; name: string; tagNames: string; inactiveDays: number; sourceCampaignId: string; engagementBucket: string; engagementDateFrom: string; engagementDateTo: string; engagementClickCount: number; createdAt: string; updatedAt: string };

function toSegmentRecord(row: SegmentRow): SegmentRecord {
  return {
    id: row.id,
    name: row.name,
    tagNames: parseTagNames(row.tagNames),
    inactiveDays: row.inactiveDays,
    sourceCampaignId: row.sourceCampaignId,
    engagementBucket: validEngagementBuckets.has(row.engagementBucket) ? (row.engagementBucket as EngagementBucket) : "",
    engagementDateFrom: row.engagementDateFrom,
    engagementDateTo: row.engagementDateTo,
    engagementClickCount: row.engagementClickCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

export async function getSegments(tenantId: string): Promise<SegmentRecord[]> {
  const rows = await prisma.segment.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
  return rows.map(toSegmentRecord);
}

export async function getSegmentById(tenantId: string, id: string): Promise<SegmentRecord | null> {
  const row = await prisma.segment.findFirst({ where: { id, tenantId } });
  return row ? toSegmentRecord(row) : null;
}

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;

type EngagementFieldsInput = { sourceCampaignId?: string; engagementBucket?: string; engagementDateFrom?: string; engagementDateTo?: string; engagementClickCount?: number | string };
type EngagementFieldsResult = { sourceCampaignId: string; engagementBucket: EngagementBucket | ""; engagementDateFrom: string; engagementDateTo: string; engagementClickCount: number; error?: string };

/**
 * engagementBucket is the trigger for the whole condition - empty clears
 * everything else too, since a leftover campaign/date with no bucket is
 * meaningless. When a bucket IS set, sourceCampaignId and the two dates are
 * each independently optional refinements (empty = unbounded on that side).
 * engagementClickCount only ever makes sense for the "clicked" bucket
 * specifically - a recipient who never clicked has no click count worth
 * matching exactly. Confirms a given campaign actually belongs to this
 * tenant, so a segment can never be pointed at another tenant's campaign
 * data.
 */
export async function resolveEngagementFields(tenantId: string, body: EngagementFieldsInput | null): Promise<EngagementFieldsResult> {
  const empty = { sourceCampaignId: "", engagementBucket: "" as const, engagementDateFrom: "", engagementDateTo: "", engagementClickCount: 0 };
  const sourceCampaignId = body?.sourceCampaignId?.trim() || "";
  const engagementBucketRaw = body?.engagementBucket?.trim() || "";
  const engagementDateFrom = body?.engagementDateFrom?.trim() || "";
  const engagementDateTo = body?.engagementDateTo?.trim() || "";
  const engagementClickCount = Number(body?.engagementClickCount) || 0;

  if (!engagementBucketRaw) {
    if (sourceCampaignId || engagementDateFrom || engagementDateTo || engagementClickCount) return { ...empty, error: "اختر حالة التفاعل أولًا" };
    return empty;
  }
  if (!validEngagementBuckets.has(engagementBucketRaw)) return { ...empty, error: "حالة تفاعل غير صالحة" };
  if (engagementDateFrom && !isoDatePattern.test(engagementDateFrom)) return { ...empty, error: "تنسيق تاريخ البداية غير صالح" };
  if (engagementDateTo && !isoDatePattern.test(engagementDateTo)) return { ...empty, error: "تنسيق تاريخ النهاية غير صالح" };
  if (engagementDateFrom && engagementDateTo && engagementDateFrom > engagementDateTo) return { ...empty, error: "تاريخ البداية يجب أن يسبق تاريخ النهاية" };
  if (engagementClickCount < 0 || !Number.isInteger(engagementClickCount)) return { ...empty, error: "عدد النقرات غير صالح" };
  if (engagementClickCount > 0 && engagementBucketRaw !== "clicked") return { ...empty, error: "عدد النقرات يُستخدم فقط مع حالة \"تفاعل\"" };

  if (sourceCampaignId) {
    const campaign = await prisma.campaign.findFirst({ where: { id: sourceCampaignId, tenantId } });
    if (!campaign) return { ...empty, error: "الحملة المختارة غير موجودة" };
  }

  return { sourceCampaignId, engagementBucket: engagementBucketRaw as EngagementBucket, engagementDateFrom, engagementDateTo, engagementClickCount };
}

type SegmentInput = { name: string; tagNames: string[]; inactiveDays: number; sourceCampaignId: string; engagementBucket: EngagementBucket | ""; engagementDateFrom: string; engagementDateTo: string; engagementClickCount: number };

export async function createSegment(tenantId: string, input: SegmentInput): Promise<SegmentRecord> {
  const now = new Date().toISOString();
  const row = await prisma.segment.create({
    data: {
      id: `seg-${randomUUID()}`,
      tenantId,
      name: input.name,
      tagNames: JSON.stringify(input.tagNames),
      inactiveDays: input.inactiveDays,
      sourceCampaignId: input.sourceCampaignId,
      engagementBucket: input.engagementBucket,
      engagementDateFrom: input.engagementDateFrom,
      engagementDateTo: input.engagementDateTo,
      engagementClickCount: input.engagementClickCount,
      createdAt: now,
      updatedAt: now
    }
  });
  return toSegmentRecord(row);
}

export async function updateSegment(tenantId: string, id: string, input: SegmentInput): Promise<SegmentRecord | null> {
  const existing = await prisma.segment.findFirst({ where: { id, tenantId } });
  if (!existing) return null;
  const row = await prisma.segment.update({
    where: { id },
    data: {
      name: input.name,
      tagNames: JSON.stringify(input.tagNames),
      inactiveDays: input.inactiveDays,
      sourceCampaignId: input.sourceCampaignId,
      engagementBucket: input.engagementBucket,
      engagementDateFrom: input.engagementDateFrom,
      engagementDateTo: input.engagementDateTo,
      engagementClickCount: input.engagementClickCount,
      updatedAt: new Date().toISOString()
    }
  });
  return toSegmentRecord(row);
}

export async function deleteSegment(tenantId: string, id: string): Promise<boolean> {
  const existing = await prisma.segment.findFirst({ where: { id, tenantId } });
  if (!existing) return false;
  await prisma.segment.delete({ where: { id } });
  return true;
}

/**
 * A customer's tags/activity are aggregates across all of its conversations
 * (a customer can have several - one per connected channel), so both checks
 * below look across the whole set rather than a single conversation.
 */
export function matchesAnyTag(customerTagNames: string[], filterTagNames: string[]): boolean {
  if (!filterTagNames.length) return true;
  return customerTagNames.some((tagName) => filterTagNames.includes(tagName));
}

/**
 * lastActivityAt defaults to "" for a conversation that never had activity
 * recorded - treated as "always inactive" rather than excluded, since a
 * customer who has never interacted certainly hasn't interacted recently.
 */
export function isCustomerInactive(mostRecentActivityAt: string, inactiveDays: number, now: Date = new Date()): boolean {
  if (inactiveDays <= 0) return true;
  if (!mostRecentActivityAt) return true;
  const cutoff = new Date(now.getTime() - inactiveDays * 24 * 60 * 60 * 1000).toISOString();
  return mostRecentActivityAt < cutoff;
}

/**
 * phone -> ISO time the customer opted out of marketing. A recipient counts as "unsubscribed" for a
 * campaign when the opt-out happened at/after that campaign's send (an older opt-out would have
 * stopped the send itself, so it can't be attributed to it).
 */
export async function loadOptOutMap(tenantId: string): Promise<Map<string, string>> {
  const customers = await prisma.customer.findMany({ where: { tenantId, marketingOptOut: 1 }, select: { phone: true, marketingOptOutAt: true } });
  const map = new Map<string, string>();
  for (const customer of customers) {
    const phone = normalizeWhatsAppPhone(customer.phone);
    if (phone) map.set(phone, customer.marketingOptOutAt || "");
  }
  return map;
}

export function recipientUnsubscribed(optOuts: Map<string, string>, phone: string, sentAt: string): boolean {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized || !optOuts.has(normalized)) return false;
  const optOutAt = optOuts.get(normalized) || "";
  return !sentAt || !optOutAt || optOutAt >= sentAt;
}

/** Shares each read by its key, so a request that resolves several segments asks the database once. */
export function shareReads() {
  const reads = new Map<string, Promise<unknown>>();
  return <T>(key: string, read: () => Promise<T>): Promise<T> => {
    if (!reads.has(key)) reads.set(key, read());
    return reads.get(key) as Promise<T>;
  };
}
export type SharedReads = ReturnType<typeof shareReads>;

/** Every customer a segment can match, with the tags and latest activity of all of their conversations. */
export async function loadSegmentCustomers(tenantId: string) {
  const [customers, conversations, tags] = await Promise.all([
    prisma.customer.findMany({ where: { tenantId, ...notLinkedinCustomer }, select: { id: true, name: true, phone: true } }),
    prisma.conversation.findMany({ where: { customer: { tenantId } }, select: { id: true, customerId: true, lastActivityAt: true } }),
    prisma.conversationTag.findMany({ where: { conversation: { customer: { tenantId } } } })
  ]);
  const byId = new Map(customers.map((customer) => [customer.id, { ...customer, tagNames: [] as string[], lastActivityAt: "" }]));
  const byConversation = new Map(conversations.map((conversation) => [conversation.id, byId.get(conversation.customerId)]));
  for (const { customerId, lastActivityAt } of conversations) {
    const customer = byId.get(customerId);
    if (customer && lastActivityAt > customer.lastActivityAt) customer.lastActivityAt = lastActivityAt;
  }
  for (const tag of tags) byConversation.get(tag.conversationId)?.tagNames.push(tag.tagName);
  return [...byId.values()];
}

/** sentAt is only ever set on a successfully-sent recipient row, as a plain ISO string - lexicographic comparison works fine for the range bounds. */
function sentAtRangeWhere(dateFrom: string, dateTo: string): { sentAt?: { gte?: string; lte?: string } } {
  if (!dateFrom && !dateTo) return {};
  return {
    sentAt: {
      ...(dateFrom ? { gte: dateFrom } : {}),
      ...(dateTo ? { lte: `${dateTo}T23:59:59.999Z` } : {})
    }
  };
}

type EngagementRow = { campaignId?: string; phone: string; sentAt: string; lastSentAt?: string; status: string; readAt: string; clickedAt: string; repliedAt: string; deliveryFailed: number; clickCount: number };

/**
 * CampaignRecipient has no customerId - it's only ever matched to a
 * customer by normalized phone, same as everywhere else in this file.
 * engagementBucket being empty means the whole condition is off (enforced
 * by resolveEngagementFields); sourceCampaignId and the two dates are each
 * independently optional beyond that. Maps each matching phone to the name
 * of whichever campaign produced the match (first one found is kept - a
 * phone can only appear more than once here when sourceCampaignId is empty
 * and it matched the bucket in more than one campaign). Without "named" the
 * campaign is not known, and the sends of a number that look the same come as one row.
 */
async function resolveCampaignEngagementMatches(tenantId: string, criteria: SegmentCriteria, once: SharedReads, named: boolean): Promise<Map<string, { campaignName: string; clickCount: number }> | null> {
  if (!criteria.engagementBucket) return null;
  const range = sentAtRangeWhere(criteria.engagementDateFrom, criteria.engagementDateTo);
  const where = { tenantId, ...(criteria.sourceCampaignId ? { campaignId: criteria.sourceCampaignId } : {}), ...range };
  const [recipients, campaigns, optOuts] = await Promise.all([
    once<EngagementRow[]>(JSON.stringify([named, where]), () => named
      ? prisma.campaignRecipient.findMany({
        where,
        select: { campaignId: true, phone: true, sentAt: true, status: true, readAt: true, clickedAt: true, repliedAt: true, deliveryFailed: true, clickCount: true }
      })
      : prisma.$queryRaw`
        SELECT phone, status, delivery_failed AS "deliveryFailed", click_count AS "clickCount",
          CASE WHEN read_at <> '' THEN '1' ELSE '' END AS "readAt",
          CASE WHEN clicked_at <> '' THEN '1' ELSE '' END AS "clickedAt",
          CASE WHEN replied_at <> '' THEN '1' ELSE '' END AS "repliedAt",
          MIN(sent_at) AS "sentAt", MAX(sent_at) AS "lastSentAt"
        FROM campaign_recipients
        WHERE tenant_id = ${tenantId}
          ${where.campaignId ? Prisma.sql`AND campaign_id = ${where.campaignId}` : Prisma.empty}
          ${range.sentAt?.gte ? Prisma.sql`AND sent_at >= ${range.sentAt.gte}` : Prisma.empty}
          ${range.sentAt?.lte ? Prisma.sql`AND sent_at <= ${range.sentAt.lte}` : Prisma.empty}
        GROUP BY 1, 2, 3, 4, 5, 6, 7`),
    once("campaigns", () => prisma.campaign.findMany({ where: { tenantId }, select: { id: true, name: true } })),
    once("optOuts", () => loadOptOutMap(tenantId))
  ]);
  const campaignNames = new Map(campaigns.map((campaign) => [campaign.id, campaign.name]));

  const matches = new Map<string, { campaignName: string; clickCount: number }>();
  for (const recipient of recipients) {
    // Opting out depends on when a message went, so a row standing for several sends is judged by its first and its last.
    const inBucket = (sentAt: string) => engagementBucketFor({ ...recipient, unsubscribed: recipientUnsubscribed(optOuts, recipient.phone, sentAt) }) === criteria.engagementBucket;
    if (!inBucket(recipient.sentAt) && !(recipient.lastSentAt && inBucket(recipient.lastSentAt))) continue;
    if (criteria.engagementClickCount > 0 && recipient.clickCount !== criteria.engagementClickCount) continue;
    const phone = normalizeWhatsAppPhone(recipient.phone);
    if (phone && !matches.has(phone)) matches.set(phone, { campaignName: campaignNames.get(recipient.campaignId ?? "") || "", clickCount: recipient.clickCount });
  }
  return matches;
}

export type CrossCampaignEngagementRow = { name: string; phone: string; campaignName: string; clickCount: number };
export type CrossCampaignEngagementResult = {
  counts: Record<EngagementBucket, number>;
  rows: Record<EngagementBucket, CrossCampaignEngagementRow[]>;
};

/**
 * The all-customers, cross-campaign breakdown shown on the Segments page.
 * A customer can appear in several campaigns with different outcomes, so
 * each phone is counted once under its single best engagement
 * (unsubscribed > clicked > opened > notOpened > notReceived) rather than once per
 * campaign - campaignName reflects whichever campaign produced that
 * winning engagement.
 */
export async function getCrossCampaignEngagement(tenantId: string, dateFrom: string, dateTo: string): Promise<CrossCampaignEngagementResult> {
  const recipients = await prisma.campaignRecipient.findMany({
    where: { tenantId, ...sentAtRangeWhere(dateFrom, dateTo) }
  });
  const campaignNames = new Map((await prisma.campaign.findMany({ where: { tenantId }, select: { id: true, name: true } })).map((campaign) => [campaign.id, campaign.name]));

  const bucketRank: Record<EngagementBucket, number> = { unsubscribed: 5, clicked: 4, opened: 3, notOpened: 2, notReceived: 1 };
  const optOuts = await loadOptOutMap(tenantId);
  const bestByPhone = new Map<string, { bucket: EngagementBucket; name: string; campaignName: string; clickCount: number }>();
  for (const recipient of recipients) {
    const bucket = engagementBucketFor({ ...recipient, unsubscribed: recipientUnsubscribed(optOuts, recipient.phone, recipient.sentAt) });
    if (!bucket) continue;
    const phone = normalizeWhatsAppPhone(recipient.phone);
    if (!phone) continue;
    const existing = bestByPhone.get(phone);
    if (!existing || bucketRank[bucket] > bucketRank[existing.bucket]) {
      bestByPhone.set(phone, { bucket, name: recipient.name, campaignName: campaignNames.get(recipient.campaignId) || "", clickCount: recipient.clickCount });
    }
  }

  const counts: Record<EngagementBucket, number> = { notReceived: 0, notOpened: 0, opened: 0, clicked: 0, unsubscribed: 0 };
  const rows: Record<EngagementBucket, CrossCampaignEngagementRow[]> = { notReceived: [], notOpened: [], opened: [], clicked: [], unsubscribed: [] };
  for (const [phone, { bucket, name, campaignName, clickCount }] of bestByPhone) {
    counts[bucket] += 1;
    rows[bucket].push({ name, phone, campaignName, clickCount });
  }
  return { counts, rows };
}

export async function resolveSegmentRecipients(tenantId: string, criteria: SegmentCriteria, once = shareReads()): Promise<ParsedRecipient[]> {
  const details = await getSegmentRecipientDetails(tenantId, criteria, once, false);
  return details.map((row) => ({ phone: row.phone, name: row.name }));
}

export type SegmentRecipientDetail = { name: string; phone: string; campaignName: string; clickCount: number };

/** Same matching as resolveSegmentRecipients, plus which campaign (if any) produced each row's engagement match - "" for a segment with no campaign-engagement condition, or a phone matched only by tags/inactivity. */
export async function getSegmentRecipientDetails(tenantId: string, criteria: SegmentCriteria, once = shareReads(), named = true): Promise<SegmentRecipientDetail[]> {
  const [customers, engagementMatches] = await Promise.all([
    once("customers", () => loadSegmentCustomers(tenantId)),
    resolveCampaignEngagementMatches(tenantId, criteria, once, named)
  ]);

  const now = new Date();
  const recipients: SegmentRecipientDetail[] = [];
  const seen = new Set<string>();

  for (const customer of customers) {
    if (!matchesAnyTag(customer.tagNames, criteria.tagNames)) continue;
    if (criteria.inactiveDays > 0 && !isCustomerInactive(customer.lastActivityAt, criteria.inactiveDays, now)) continue;

    const phone = normalizeWhatsAppPhone(customer.phone);
    if (!phone || seen.has(phone)) continue;
    if (engagementMatches && !engagementMatches.has(phone)) continue;
    seen.add(phone);
    const engagementMatch = engagementMatches?.get(phone);
    recipients.push({ phone, name: customer.name, campaignName: engagementMatch?.campaignName || "", clickCount: engagementMatch?.clickCount ?? 0 });
  }

  return recipients;
}

export type UnsubscribedCustomer = { name: string; phone: string; unsubscribedAt: string; campaignName: string };

/** Everyone who opted out of marketing messages, newest first, optionally narrowed to an opt-out date range; campaignName is the last campaign sent to them before they left. */
export async function getUnsubscribedCustomers(tenantId: string, dateFrom: string, dateTo: string): Promise<UnsubscribedCustomer[]> {
  const customers = await prisma.customer.findMany({
    where: {
      tenantId,
      marketingOptOut: 1,
      ...(dateFrom || dateTo ? { marketingOptOutAt: { ...(dateFrom ? { gte: dateFrom } : {}), ...(dateTo ? { lte: `${dateTo}T23:59:59.999Z` } : {}) } } : {})
    },
    select: { name: true, phone: true, marketingOptOutAt: true },
    orderBy: { marketingOptOutAt: "desc" }
  });
  if (!customers.length) return [];
  const recipients = await prisma.campaignRecipient.findMany({
    where: { tenantId, sentAt: { not: "" } },
    select: { phone: true, campaignId: true, sentAt: true },
    orderBy: { sentAt: "desc" }
  });
  const campaignNames = new Map((await prisma.campaign.findMany({ where: { tenantId }, select: { id: true, name: true } })).map((campaign) => [campaign.id, campaign.name]));
  const lastCampaignByPhone = new Map<string, string>();
  for (const recipient of recipients) {
    const phone = normalizeWhatsAppPhone(recipient.phone);
    if (phone && !lastCampaignByPhone.has(phone)) lastCampaignByPhone.set(phone, campaignNames.get(recipient.campaignId) || "");
  }
  return customers.map((customer) => {
    const phone = normalizeWhatsAppPhone(customer.phone) || customer.phone;
    return { name: customer.name, phone, unsubscribedAt: customer.marketingOptOutAt, campaignName: lastCampaignByPhone.get(phone) || "" };
  });
}
