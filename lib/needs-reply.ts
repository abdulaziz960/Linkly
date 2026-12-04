import { lastTeamReplyIndex, type ThreadMessage } from "./reply-status";

/**
 * Whether the customer is still waiting for the team, so an unanswered conversation should be escalated (lib/response-sla.ts).
 *
 * The safe answer is "yes". "No" is given only when everything the customer sent since the team's last reply is plainly closing:
 * thanks, a goodbye, an "ok" that answers no question, or a thumbs-up. Any other word, a question, an attachment or an "ok" to a
 * question or offer ("shall we book it?") still escalates.
 */

export type PendingMessage = { text: string; attachmentType?: string };

/** Arabic spelling variants folded together, tashkeel and elongation ("تمااام") removed. */
function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[ً-ٰٟـ‌-‏؜]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/(\p{L})\1{2,}/gu, "$1")
    .replace(/ا{2,}/g, "ا");
}

const words = (value: string) => normalize(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const list = (...phrases: string[]) => phrases.map(words);

/** Thanks and goodbyes: nothing is left to do, even right after a question ("لا شكرا"). */
const THANKS = list(
  "لا شكرا", "لا شكرا لك", "لا مشكور", "لا تسلم", "لا يعطيك العافيه", "لا سلامتك", "سلامتك", "no thanks", "no thank you",
  "شكرا", "شكرا لك", "شكرا لكم", "شكرن", "الف شكر", "مشكور", "مشكوره", "مشكورين", "اشكرك", "اشكركم", "متشكر", "ممنون",
  "يعطيك العافيه", "يعطيكم العافيه", "الله يعطيك العافيه", "الله يعطيكم العافيه", "يعطيك الف عافيه", "الله يعطيك الف عافيه", "يعطيكم الف عافيه", "الله يعطيكم الف عافيه", "الله يعافيك", "الله يعافيكم", "يعافيك",
  "تسلم", "تسلمين", "تسلمون", "تسلم يدك", "الله يسلمك", "تسلم العين وراعيها", "ما قصرت", "ما قصرتوا", "ما تقصر", "ما تقصرون", "كفو", "كفيت ووفيت",
  "جزاك الله خير", "جزاك الله خيرا", "جزاكم الله خير", "جزاكم الله خيرا", "الله يجزاك خير", "بارك الله فيك", "بارك الله فيكم",
  "الله يوفقك", "الله يوفقكم", "بالتوفيق", "الله يسعدك", "الله يسعدكم", "الله يحفظك",
  "زاد فضلك", "زاد فضلكم", "الله يزيد فضلك", "الله يزيد فضلكم", "كثر خيرك", "كثر خيركم", "كثر الله خيرك", "كثر الله خيركم", "الله يكثر خيرك", "الله يكثر خيركم",
  "بيض الله وجهك", "بيض الله وجهكم", "الله يبيض وجهك", "الله يبيض وجهكم", "الله يطول عمرك", "يطول عمرك", "يسلمو", "ماقصرت", "ماقصرتوا", "ماتقصر", "ماتقصرون",
  "مع السلامه", "في امان الله", "فمان الله", "الله معك", "باي", "الي اللقاء",
  "thanks", "thank you", "thank u", "thanks a lot", "thank you so much", "thanks so much", "thx", "tnx", "ty", "appreciate it", "much appreciated",
  "bye", "goodbye", "good bye", "see you", "have a nice day", "have a good day"
);

/** "Ok": closing on its own, but an answer that needs action when the team had just asked something. A plain "yes" is not listed: it always escalates. */
const ACKNOWLEDGEMENTS = list(
  "تمام", "تم", "طيب", "طيب خلاص", "خلاص", "اوك", "اوكي", "اوكيه", "ماشي", "زين", "حسنا", "ممتاز", "عظيم", "رايع", "حلو", "جميل", "واضح", "وصلت", "وصل", "فهمت", "فهمت عليك",
  "ان شاء الله", "انشالله", "انشاء الله", "الحمد لله",
  "ok", "okay", "okey", "k", "kk", "tamam", "great", "good", "perfect", "cool", "nice", "awesome", "alright", "all right", "fine", "got it", "noted", "done"
);

/** Words of courtesy that add nothing on their own. */
const FILLERS = list(
  "حبيبي", "حبيبتي", "حياتي", "اخوي", "اخي", "اختي", "يا", "الغالي", "الغاليه", "عزيزي", "استاذ", "استاذه", "طال عمرك", "طال عمرك الله",
  "والله", "جدا", "مره", "كثير", "لك", "لكم", "انت", "انتم", "على", "علي", "so", "very", "much", "dear", "sir", "man", "bro"
);

// Longest first, so "لا شكرا" is read as one phrase and not as "لا" followed by "شكرا".
const longestFirst = (phrases: string[]) => [...new Set(phrases)].sort((a, b) => b.length - a.length);
const THANKS_ORDERED = longestFirst(THANKS);
const ACKNOWLEDGEMENTS_ORDERED = longestFirst(ACKNOWLEDGEMENTS);
const FILLERS_ORDERED = longestFirst(FILLERS);

function takeOut(text: string, phrases: string[]): { rest: string; found: boolean } {
  let rest = ` ${text} `;
  let found = false;
  for (const phrase of phrases) {
    while (rest.includes(` ${phrase} `)) {
      rest = rest.replace(` ${phrase} `, " ");
      found = true;
    }
  }
  return { rest: rest.trim(), found };
}

const QUESTION_MARK = /[?؟]/;
const OFFER = new RegExp(`(^| )(${list("هل", "تبي", "تبين", "تبون", "تبغي", "تبغا", "تبغون", "ودك", "ودكم", "تريد", "تريدين", "تحب", "تحبين", "تحبون", "نقدر", "would you", "do you", "shall we", "shall i", "should we", "should i", "can we", "can i").join("|")})( |$)`);

/** Whether the team's last message left something for the customer to answer. */
export function asksSomething(reply: string): boolean {
  return QUESTION_MARK.test(reply) || OFFER.test(words(reply));
}

const PICTOGRAPH = /\p{Extended_Pictographic}/u;
const CLOSING_EMOJI = new Set(["👍", "👌", "🙏", "❤", "♥", "🌹", "🌷", "💐", "✅", "✔", "☑", "🤝", "😊", "🙂", "😍", "🥰", "💚", "💙", "🤍", "👏", "🌟", "✨", "😄", "😁", "🫡"]);

/** The emojis of a message, without skin tones and presentation marks. */
function emojisOf(value: string): string[] {
  return [...value.replace(/[️‍]|[\u{1F3FB}-\u{1F3FF}]/gu, "")].filter((char) => PICTOGRAPH.test(char));
}

type Verdict = "closing" | "answer" | "waiting";

/** "closing": nothing to do. "answer": an ok or thumbs-up, which matters only after a question. "waiting": the customer expects a reply. */
function judge(message: PendingMessage): Verdict {
  if (message.attachmentType) return "waiting";
  let text = message.text.trim();
  // WhatsApp reactions are stored as a line of their own (lib/whatsapp-inbound-text.ts).
  if (text === "أزال تفاعله على رسالة") return "closing";
  const reaction = /^تفاعل (.+) على رسالة$/u.exec(text);
  if (reaction) text = reaction[1];

  if (QUESTION_MARK.test(text)) return "waiting";
  const emojis = emojisOf(text);
  if (emojis.some((emoji) => !CLOSING_EMOJI.has(emoji))) return "waiting";

  const plain = words(text.replace(/\p{Extended_Pictographic}|[️‍]|[\u{1F3FB}-\u{1F3FF}]/gu, " "));
  // Only emojis: a thumbs-up, which answers a question like an "ok" does. Nothing readable at all is not assumed to be closing.
  if (!plain) return emojis.length ? "answer" : "waiting";

  const thanks = takeOut(plain, THANKS_ORDERED);
  const acknowledgement = takeOut(thanks.rest, ACKNOWLEDGEMENTS_ORDERED);
  if (takeOut(acknowledgement.rest, FILLERS_ORDERED).rest || (!thanks.found && !acknowledgement.found)) return "waiting";
  // "تمام شكرا" after an offer accepts it.
  return acknowledgement.found ? "answer" : "closing";
}

/**
 * The same question asked of a whole thread, oldest first; system notes are ignored. What is pending is everything the
 * customer sent since a person last replied (an automatic message in between answers nothing). An "ok" is read against
 * the message they were answering: the last one that reached them before their newest.
 */
export function stillAwaitsReply(thread: Array<PendingMessage & ThreadMessage>): boolean {
  const real = thread.filter((message) => message.direction === "in" || message.direction === "out");
  const pending = real.slice(lastTeamReplyIndex(real) + 1).filter((message) => message.direction === "in");
  const newest = real.map((message) => message.direction).lastIndexOf("in");
  const answered = real.slice(0, Math.max(newest, 0)).reverse().find((message) => message.direction === "out" && message.deliveryStatus !== "failed");
  return needsReply(pending, answered?.text ?? "");
}

/** What `escalatedForMessageId` holds once a person removed the alert by hand, up to the customer's message `messageId`. */
export const dismissedMarker = (messageId: string) => `dismissed:${messageId}`;

/** The messages that came after the ones an alert was removed for (the whole thread when none was). */
export function sinceDismissal<T extends { id: string }>(thread: T[], marker: string): T[] {
  const at = thread.findIndex((message) => dismissedMarker(message.id) === marker);
  return at === -1 ? thread : thread.slice(at + 1);
}

/** Whether the alert raised for `messageId` still stands: no team reply since that message, and something still pending. */
export function isStillEscalated(thread: Array<PendingMessage & ThreadMessage & { id: string }>, messageId: string): boolean {
  const at = thread.findIndex((message) => message.id === messageId);
  return at !== -1 && at > lastTeamReplyIndex(thread) && stillAwaitsReply(thread);
}

/**
 * @param pending every message from the customer since the team's last reply
 * @param previousReply the text of that reply ("" when the team never replied)
 */
export function needsReply(pending: PendingMessage[], previousReply = ""): boolean {
  const asked = asksSomething(previousReply);
  return pending.some((message) => {
    const verdict = judge(message);
    return verdict === "waiting" || (verdict === "answer" && asked);
  });
}
