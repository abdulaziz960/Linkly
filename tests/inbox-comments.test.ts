import { describe, expect, it } from "vitest";
import { instagramReplyWindow, localizeCommentText } from "../lib/inbox-comments";

describe("comment prefixes in the inbox", () => {
  it("translates both prefixes in the English interface", () => {
    expect(localizeCommentText("instagram", "تعليق: كم السعر؟", "en")).toBe("Comment: كم السعر؟");
    expect(localizeCommentText("instagram", "رد على التعليق: 100", "en")).toBe("Comment reply: 100");
  });

  it("leaves the Arabic interface, other channels and ordinary messages alone", () => {
    expect(localizeCommentText("instagram", "تعليق: مرحبا", "ar")).toBe("تعليق: مرحبا");
    expect(localizeCommentText("whatsapp", "تعليق: مرحبا", "en")).toBe("تعليق: مرحبا");
    expect(localizeCommentText("instagram", "عندي تعليق: مرحبا", "en")).toBe("عندي تعليق: مرحبا");
  });
});

describe("Instagram reply window", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const hoursAgo = (hours: number) => now - hours * 3_600_000;

  it("moves from standard to human agent to ended", () => {
    expect(instagramReplyWindow(undefined, now)).toBe("standard");
    expect(instagramReplyWindow(hoursAgo(23), now)).toBe("standard");
    expect(instagramReplyWindow(hoursAgo(24), now)).toBe("human_agent");
    expect(instagramReplyWindow(hoursAgo(167), now)).toBe("human_agent");
    expect(instagramReplyWindow(hoursAgo(168), now)).toBe("ended");
  });
});
