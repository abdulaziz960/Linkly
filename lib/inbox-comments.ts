// Comments are stored with an Arabic prefix (see the Instagram webhook and the
// YouTube / LinkedIn inboxes), and replies to them with another. The stored text
// stays as it is - the inbox matches on it - and only what is shown is translated.
const COMMENT_CHANNELS = new Set(["instagram", "youtube", "linkedin", "facebook", "tiktok"]);

const PREFIXES: [stored: string, english: string][] = [
  ["رد على التعليق:", "Comment reply:"],
  ["تعليق:", "Comment:"]
];

export function localizeCommentText(channel: string | undefined, text: string, language: "ar" | "en") {
  if (language !== "en" || !channel || !COMMENT_CHANNELS.has(channel)) return text;
  const match = PREFIXES.find(([stored]) => text.startsWith(stored));
  return match ? match[1] + text.slice(match[0].length) : text;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * Where an Instagram conversation stands against Meta's messaging windows,
 * counted from the customer's last message: up to 24 hours a normal reply,
 * up to 7 days a reply tagged HUMAN_AGENT (added by the send route), and
 * nothing after that until the customer writes again.
 */
export function instagramReplyWindow(lastInboundAt: number | undefined, now: number): "standard" | "human_agent" | "ended" {
  if (!lastInboundAt) return "standard";
  const age = now - lastInboundAt;
  if (age < DAY) return "standard";
  return age < 7 * DAY ? "human_agent" : "ended";
}
