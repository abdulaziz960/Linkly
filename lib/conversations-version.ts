import { createHash } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

/**
 * A small fingerprint of the inbox a user can see, which never reads message bodies: the conversations' own
 * fields (with the customer's name and phone), and per-delivery-status message counts with the newest message
 * time, plus counts of transcripts, attachments and tags. A new message, a deletion, a delivery update
 * (sent -> delivered -> read), a status / assignee change, an attachment arriving or a tag moves it.
 *
 * GET /api/conversations uses it as is, to answer an unchanged inbox from memory instead of rebuilding the 2 MB
 * body. GET /api/conversations/version (the dashboard's live check) passes `activeSince`: messages are then
 * counted only in conversations active since that time, because counting all of them was most of its cost. What
 * that misses - a message-only change in a quiet conversation that does not touch the conversation itself, such as
 * a late receipt, a transcript or a system note - reaches the dashboard with its 30-second refresh, which uses
 * the complete fingerprint. The two values are never compared with each other.
 */
export async function inboxFingerprint(tenantId: string, assignee: string | string[] | undefined, activeSince = ""): Promise<string> {
  const assigneeFilter = Array.isArray(assignee) ? { in: assignee } : assignee;
  const conversationWhere = assigneeFilter ? { tenantId, assignee: assigneeFilter } : { tenantId };
  const names = [assignee || []].flat();
  // An empty list sees nothing, as `in: []` does.
  const scope = !assignee ? Prisma.empty : names.length ? Prisma.sql`AND c.assignee IN (${Prisma.join(names)})` : Prisma.sql`AND 1 = 0`;

  // Postgres answers with 32 characters instead of the whole text (2 MB for 10,000 conversations). SQLite has no hash function.
  const digest = Prisma.raw(process.env.DATABASE_URL?.startsWith("postgres") ? "md5" : "");

  const [conversations, messageGroups, tags] = await Promise.all([
    // One line of text per conversation, joined by the database: thousands of row objects cost far more to receive.
    // Sorted so that the same data always gives the same text.
    prisma.$queryRaw`
      SELECT ${digest}(string_agg(line, '\u001e')) AS lines FROM (
        SELECT concat_ws('\u001f', c.id, c.status, c.assignee, c.unread, c.window_expired, c.last_activity_at, c.last_message,
          c.rating, c.closed_at, c.pipeline_stage, c.deal_value, c.customer_id, cu.name, cu.phone) AS line
        FROM conversations c INNER JOIN customers cu ON cu.id = c.customer_id
        WHERE c.tenant_id = ${tenantId} ${scope}
        ORDER BY c.last_activity_at, c.id
      ) ordered`,
    // Attachments and transcripts are counted because both can be stored after the message itself.
    prisma.$queryRaw`
      SELECT m.delivery_status, COUNT(*) AS total, MAX(m.created_at) AS newest,
        SUM(CASE WHEN m.transcript <> '' THEN 1 ELSE 0 END) AS transcripts,
        SUM(CASE WHEN m.attachment_type <> '' THEN 1 ELSE 0 END) AS attachments
      FROM conversations c INNER JOIN messages m ON m.conversation_id = c.id
      WHERE c.tenant_id = ${tenantId} AND c.last_activity_at >= ${activeSince} ${scope}
      GROUP BY m.delivery_status ORDER BY m.delivery_status`,
    // Per tag name, so swapping one tag for another moves it even though the total stays the same.
    prisma.conversationTag.groupBy({ by: ["tagName"], where: { conversation: conversationWhere }, _count: { _all: true } })
  ]);

  const fingerprint = JSON.stringify([conversations, messageGroups, tags.map((tag) => [tag.tagName, tag._count._all]).sort()], (_key, value) => (typeof value === "bigint" ? String(value) : value));
  return createHash("sha1").update(fingerprint).digest("base64url");
}
