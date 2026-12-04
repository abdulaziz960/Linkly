import { describe, expect, it } from "vitest";
import { asksSomething, needsReply } from "../lib/needs-reply";

const said = (...texts: string[]) => texts.map((text) => ({ text }));

describe("needsReply", () => {
  it.each([
    "زاد فضلك", "تمام زاد فضلك", "الله يزيد فضلك", "كثر الله خيرك", "بيض الله وجهك", "الله يطول عمرك", "ما قصرتوا", "يسلمو",
    "تمام", "تماااام", "تماام", "أوكي", "طيب خلاص", "شكرا", "شكرًا لك حبيبي", "تمام شكراً", "يعطيك العافية", "الله يعطيك ألف عافية",
    "الله يعطيك العافية يا الغالي", "مشكور ما قصرت", "جزاك الله خير", "مع السلامة", "ان شاء الله", "تسلم 🌹", "👍", "👍🏼", "🙏❤️", "ok",
    "OK, thanks!", "thank you so much", "Got it.", "تفاعل ❤️ على رسالة", "أزال تفاعله على رسالة"
  ])("does not escalate a closing message after a statement: %s", (text) => {
    expect(needsReply(said(text), "تم تأكيد طلبك وسيصلك غدًا")).toBe(false);
  });

  it.each([
    "متى يوصل؟", "شكرا، بس متى يوصل", "تمام ابغى اغير العنوان", "ابي الغي الطلب", "ما وصلني شي", "السلام عليكم", "هلا", "نعم", "إيه", "أكيد",
    "لا", "؟", "تمام؟", "😡", "👎", "تفاعل 😡 على رسالة", "ok but it is broken", "yes please", "0501234567", "...", "حبيبي"
  ])("escalates anything that may still expect a reply: %s", (text) => {
    expect(needsReply(said(text), "تم تأكيد طلبك")).toBe(true);
  });

  it.each(["تمام", "اوك", "طيب", "👍", "تمام شكرا", "ok"])("escalates '%s' when it accepts a question or an offer", (text) => {
    expect(needsReply(said(text), "تبي نحجز لك الموعد؟")).toBe(true);
    expect(needsReply(said(text), "ودك نأكد الحجز")).toBe(true);
    expect(needsReply(said(text), "Shall we book it for you")).toBe(true);
  });

  it.each(["شكرا", "لا شكرا", "لا يعطيك العافية", "لا سلامتك", "no thanks", "مشكور"])("treats '%s' as closing even after a question", (text) => {
    expect(needsReply(said(text), "تحتاج شي ثاني؟")).toBe(false);
  });

  it("escalates when an earlier unanswered message asked for something, whatever came after it", () => {
    expect(needsReply(said("تمام", "وين طلبي"), "أهلًا بك")).toBe(true);
    expect(needsReply(said("شكرا", "تمام"), "تم الإرسال")).toBe(false);
  });

  it("escalates an attachment, even one captioned with thanks", () => {
    expect(needsReply([{ text: "شكرا", attachmentType: "image" }], "تم")).toBe(true);
    expect(needsReply([{ text: "رسالة صوتية واردة", attachmentType: "audio" }], "تم")).toBe(true);
  });

  it("works when the team never replied", () => {
    expect(needsReply(said("السلام عليكم"))).toBe(true);
    expect(needsReply(said("شكرا"))).toBe(false);
  });

  it("does not read ordinary words as an offer", () => {
    expect(asksSomething("تم تأكيد طلبك")).toBe(false);
    expect(asksSomething("إذا احتجت أي شيء نحن هنا")).toBe(false);
    expect(asksSomething("هل يناسبك الأحد")).toBe(true);
  });
});
