import { describe, expect, it } from "vitest";
import {
  byLongestWaiting, clearSentDraft, draftFor, waitingSince, holdAttachment, isGroupedMessage, keepNewestOnResize, releaseAttachment, restoreFailedText,
  scrollAfterChange, setAttachmentSending, setAttachmentUploaded, attachmentSendingLabel, setDraft, settleAttachment, type HeldAttachments
} from "../lib/chat-ui";

const at = (minutes: number) => new Date(Date.UTC(2026, 10, 20, 9, 0) + minutes * 60_000).toISOString();

describe("a quoted reply belongs to one conversation", () => {
  const quoted = setDraft({}, "a", { text: "تمام", replyToId: "m1" });

  it("is forgotten once it has been sent", () => {
    expect(draftFor(clearSentDraft(quoted, "a", "تمام", "m1"), "a").replyToId).toBeFalsy();
  });

  it("survives a send from another conversation", () => {
    const withB = setDraft(quoted, "b", { text: "أهلاً" });
    expect(draftFor(clearSentDraft(withB, "b", "أهلاً"), "a").replyToId).toBe("m1");
  });

  it("survives when it was chosen after the message had left", () => {
    expect(draftFor(clearSentDraft(quoted, "a", "تمام"), "a").replyToId).toBe("m1");
  });
});

describe("after a send attempt", () => {
  const file = { name: "quote.pdf" };
  const sending = setAttachmentSending(holdAttachment<typeof file>({}, "a", file), "a", file, true);

  it("lets go of a file that went out", () => {
    expect(settleAttachment(sending, "a", file, true)).toEqual({});
  });

  it("keeps a file that did not go out, ready for another try", () => {
    expect(settleAttachment(sending, "a", file, false).a).toEqual({ attachment: file, sending: false });
  });
});

describe("what the thread does when its messages change", () => {
  const reading = { switched: false, following: false, added: 2, lastIsMine: false };

  it("goes to the newest message on opening, while following, and after sending", () => {
    expect(scrollAfterChange({ ...reading, switched: true })).toBe("latest");
    expect(scrollAfterChange({ ...reading, following: true })).toBe("latest");
    expect(scrollAfterChange({ ...reading, lastIsMine: true })).toBe("latest");
  });

  it("counts new messages for someone reading older ones", () => {
    expect(scrollAfterChange(reading)).toBe("count");
  });

  it("leaves that reader alone when nothing was added", () => {
    expect(scrollAfterChange({ ...reading, added: 0, lastIsMine: true })).toBe("stay");
    expect(scrollAfterChange({ ...reading, added: -1 })).toBe("stay");
  });
});

describe("drafts belong to one conversation", () => {
  it("keeps what was typed for each conversation apart", () => {
    const drafts = setDraft({}, "a", { text: "رد لنورة" });
    expect(draftFor(drafts, "a")).toEqual({ text: "رد لنورة", mode: "reply" });
    expect(draftFor(drafts, "b")).toEqual({ text: "", mode: "reply" });
  });

  it("remembers the private note mode only where it was chosen", () => {
    const drafts = setDraft({}, "a", { mode: "note" });
    expect(draftFor(drafts, "a").mode).toBe("note");
    expect(draftFor(drafts, "b").mode).toBe("reply");
  });

  it("clears a draft after sending, unless more was typed meanwhile", () => {
    const drafts = setDraft({}, "a", { text: " أهلاً " });
    expect(draftFor(clearSentDraft(drafts, "a", "أهلاً"), "a").text).toBe("");
    const typedMore = setDraft(drafts, "a", { text: "أهلاً وسهلاً" });
    expect(draftFor(clearSentDraft(typedMore, "a", "أهلاً"), "a").text).toBe("أهلاً وسهلاً");
  });

  it("ignores changes when no conversation is open", () => {
    expect(setDraft({}, "", { text: "x" })).toEqual({});
  });
});

describe("an attachment waiting to be sent belongs to one conversation", () => {
  const forA = { name: "for-a.pdf" };
  const forB = { name: "for-b.pdf" };
  const none: HeldAttachments<{ name: string }> = {};

  it("holds one for each conversation", () => {
    const held = holdAttachment(holdAttachment(none, "a", forA), "b", forB);
    expect(held.a).toEqual({ attachment: forA, sending: false });
    expect(held.b).toEqual({ attachment: forB, sending: false });
  });

  it("keeps another customer's file when a slow send finishes", () => {
    const sending = setAttachmentSending(holdAttachment(none, "a", forA), "a", forA, true);
    const withB = holdAttachment(sending, "b", forB);
    expect(withB.b.sending).toBe(false);
    const done = releaseAttachment(withB, "a", forA);
    expect(done.a).toBeUndefined();
    expect(done.b).toEqual({ attachment: forB, sending: false });
  });

  it("does not drop or mark a newer file when an older one reports back", () => {
    const newer = { name: "newer.pdf" };
    const held = holdAttachment(holdAttachment(none, "a", forA), "a", newer);
    expect(releaseAttachment(held, "a", forA).a).toEqual({ attachment: newer, sending: false });
    expect(setAttachmentSending(held, "a", forA, true).a).toEqual({ attachment: newer, sending: false });
  });

  it("ignores a file picked with no conversation open", () => {
    expect(holdAttachment(none, "", forA)).toEqual({});
  });
});

describe("putting a failed message back in the reply box", () => {
  it("fills an empty box", () => {
    expect(restoreFailedText({ text: "  ", mode: "reply" }, "عرض السعر")).toBe("عرض السعر");
  });

  it("keeps what is already typed and adds the failed message under it", () => {
    expect(restoreFailedText({ text: "مسودتي ", mode: "reply" }, "عرض السعر")).toBe("مسودتي\nعرض السعر");
  });

  it("adds it only once", () => {
    expect(restoreFailedText({ text: "مسودتي\nعرض السعر", mode: "reply" }, "عرض السعر")).toBe("مسودتي\nعرض السعر");
    expect(restoreFailedText({ text: "عرض السعر", mode: "reply" }, "عرض السعر")).toBe("عرض السعر");
  });

  it("refuses while a private note is being written, so the note cannot go to the customer", () => {
    expect(restoreFailedText({ text: "ملاحظة داخلية", mode: "note" }, "عرض السعر")).toBeNull();
    expect(restoreFailedText({ text: "", mode: "note" }, "عرض السعر")).toBe("عرض السعر");
  });
});

describe("staying at the newest message when the thread changes height", () => {
  function setup(following: boolean) {
    const box = { scrollTop: 100, scrollHeight: 900 };
    let resize = () => {};
    const watched: unknown[] = [];
    let disconnected = false;
    class FakeObserver {
      constructor(callback: () => void) { resize = callback; }
      observe(target: unknown) { watched.push(target); }
      disconnect() { disconnected = true; }
    }
    const stop = keepNewestOnResize(box, () => following, FakeObserver);
    return { box, resize: () => resize(), watched, stop, isDisconnected: () => disconnected };
  }

  it("scrolls back down for a reader who was at the bottom", () => {
    const { box, resize, watched } = setup(true);
    expect(watched).toEqual([box]);
    resize();
    expect(box.scrollTop).toBe(900);
  });

  it("leaves someone reading older messages where they are", () => {
    const { box, resize } = setup(false);
    resize();
    expect(box.scrollTop).toBe(100);
  });

  it("stops watching when asked", () => {
    const { stop, isDisconnected } = setup(true);
    stop();
    expect(isDisconnected()).toBe(true);
  });
});

describe("who is waiting for a reply", () => {
  const talk = (name: string, steps: Array<[string, number, string?, string?]>, status = "assigned") => ({ name, status, messages: steps.map(([direction, minute, author, deliveryStatus]) => ({ direction, createdAt: at(minute), author, deliveryStatus })) });
  const time = (minute: number) => new Date(at(minute)).getTime();

  it("counts from the customer's last message, whatever notes follow it", () => {
    expect(waitingSince(talk("a", [["out", 0], ["in", 5], ["in", 40], ["note", 41]]))).toBe(time(40));
  });

  it("keeps waiting through the bot, the off-hours notice and a reply that failed to send", () => {
    for (const [author, status] of [["الرد الآلي"], ["رد آلي - خارج أوقات الدوام"], ["الأتمتة"], ["Linkly"], ["سارة", "failed"]]) {
      expect(waitingSince(talk("a", [["in", 5], ["out", 6, author, status]]))).toBe(time(5));
    }
  });

  it("ends the wait with a reply from the team, the channel's own app or the developers' API", () => {
    for (const author of ["سارة", "", "واجهة API"]) expect(waitingSince(talk("a", [["in", 5], ["out", 6, author]]))).toBe(0);
    expect(waitingSince(talk("a", [["in", 5], ["out", 6, "سارة"], ["out", 7, "الرد الآلي"]]))).toBe(0);
  });

  it("is nobody once the team replied or the conversation closed", () => {
    expect(waitingSince(talk("a", [["in", 0], ["out", 3]]))).toBe(0);
    expect(waitingSince(talk("a", [["in", 0]], "closed"))).toBe(0);
    expect(waitingSince(talk("a", []))).toBe(0);
  });

  it("lists the longest waiting first, then the rest in the order asked for", () => {
    const list = [talk("answered-old", [["out", 1]]), talk("new-wait", [["in", 50]]), talk("answered-new", [["out", 60]]), talk("old-wait", [["in", 10], ["in", 55]])];
    const newest = (a: (typeof list)[number], b: (typeof list)[number]) => b.messages.at(-1)!.createdAt.localeCompare(a.messages.at(-1)!.createdAt);
    // "old-wait" wrote again at 55, so it has now waited less than "new-wait".
    expect(list.sort((a, b) => byLongestWaiting(a, b, newest)).map((c) => c.name)).toEqual(["new-wait", "old-wait", "answered-new", "answered-old"]);
  });
});

describe("grouping messages from the same side", () => {
  const base = { direction: "out", author: "سارة", createdAt: at(0) };

  it("groups a follow-up from the same author within five minutes", () => {
    expect(isGroupedMessage(base, { ...base, createdAt: at(4) })).toBe(true);
  });

  it("starts a new group after a pause, another author, another side or another day", () => {
    expect(isGroupedMessage(base, { ...base, createdAt: at(6) })).toBe(false);
    expect(isGroupedMessage(base, { ...base, author: "فهد", createdAt: at(1) })).toBe(false);
    expect(isGroupedMessage(base, { ...base, direction: "note", createdAt: at(1) })).toBe(false);
    // 20:58 and 21:01 UTC fall on two different days in Riyadh (UTC+3).
    expect(isGroupedMessage({ ...base, createdAt: "2026-11-20T20:58:00.000Z" }, { ...base, createdAt: "2026-11-20T21:01:00.000Z" })).toBe(false);
  });

  it("never groups with system lines or messages without a time", () => {
    expect(isGroupedMessage({ ...base, source: { type: "system_assignment" } }, { ...base, createdAt: at(1) })).toBe(false);
    expect(isGroupedMessage(base, { ...base, createdAt: "" })).toBe(false);
    expect(isGroupedMessage(undefined, base)).toBe(false);
  });
});

describe("upload progress of a waiting attachment", () => {
  const file = { name: "a.pdf" };
  const t = (ar: string) => ar;

  it("is recorded only while that file is on its way, and never goes back", () => {
    let held = holdAttachment({}, "c1", file);
    expect(setAttachmentUploaded(held, "c1", file, .5)).toBe(held);
    held = setAttachmentSending(held, "c1", file, true);
    held = setAttachmentUploaded(held, "c1", file, .45);
    expect(held.c1.uploaded).toBe(.45);
    expect(setAttachmentUploaded(held, "c1", file, .3)).toBe(held);
    expect(setAttachmentUploaded(held, "c1", { name: "other.pdf" }, .9)).toBe(held);
    held = setAttachmentUploaded(held, "c1", file, 2);
    expect(held.c1.uploaded).toBe(1);
    // A failed send puts the card back with no progress left on it.
    held = settleAttachment(held, "c1", file, false);
    expect(held.c1).toEqual({ attachment: file, sending: false });
  });

  it("says uploading with a percentage, then sending to WhatsApp", () => {
    expect(attachmentSendingLabel(undefined, t)).toBe("جارٍ الإرسال...");
    expect(attachmentSendingLabel(.456, t)).toBe("جارٍ الرفع 45٪");
    expect(attachmentSendingLabel(1, t)).toBe("جارٍ الإرسال لواتساب...");
  });
});
