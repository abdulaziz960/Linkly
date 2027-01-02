import { describe, expect, it } from "vitest";
import { clusterSimilarTexts, normalizeArabicText, textSimilarity, SIMILARITY_CLUSTER_THRESHOLD } from "../lib/text-similarity";

describe("normalizeArabicText", () => {
  it("strips diacritics and tatweel", () => {
    expect(normalizeArabicText("شُكْراً جَزيلاً")).toBe(normalizeArabicText("شكرا جزيلا"));
    expect(normalizeArabicText("مرحبـــا")).toBe(normalizeArabicText("مرحبا"));
  });

  it("unifies alef and alef-maksura variants", () => {
    expect(normalizeArabicText("أهلاً")).toBe(normalizeArabicText("اهلا"));
    expect(normalizeArabicText("إلى متى")).toBe(normalizeArabicText("الى متي"));
    expect(normalizeArabicText("على")).toBe(normalizeArabicText("علي"));
  });

  it("collapses whitespace and punctuation", () => {
    expect(normalizeArabicText("  مرحبا،   كيف حالك؟  ")).toBe("مرحبا كيف حالك");
  });
});

describe("textSimilarity", () => {
  it("scores a near-duplicate rewording well above the cluster threshold", () => {
    const a = "شكراً جزيلاً على تواصلكم معنا، نتشرف بخدمتكم دائماً";
    const b = "شكرا كثير على تواصلكم معنا، نتشرف بخدمتكم دائما";
    expect(textSimilarity(a, b)).toBeGreaterThan(SIMILARITY_CLUSTER_THRESHOLD + 0.2);
  });

  it("scores a differently-worded but same-meaning reply above the cluster threshold", () => {
    const a = "تم استلام طلبكم وسيتم التواصل معكم خلال 24 ساعة";
    const b = "استلمنا طلبكم وبنتواصل معاكم خلال يوم واحد";
    expect(textSimilarity(a, b)).toBeGreaterThan(SIMILARITY_CLUSTER_THRESHOLD);
  });

  it("scores unrelated replies well below the cluster threshold", () => {
    const a = "شكراً جزيلاً على تواصلكم معنا، نتشرف بخدمتكم دائماً";
    const b = "السعر يبدأ من 500 ريال شامل الضريبة";
    expect(textSimilarity(a, b)).toBeLessThan(SIMILARITY_CLUSTER_THRESHOLD - 0.1);

    const c = "يعطيكم العافية على تواصلكم، نقدر لكم ثقتكم فينا";
    const d = "تم استلام طلبكم وسيتم التواصل معكم خلال 24 ساعة";
    expect(textSimilarity(c, d)).toBeLessThan(SIMILARITY_CLUSTER_THRESHOLD - 0.1);
  });

  it("returns 0 for empty or whitespace-only input", () => {
    expect(textSimilarity("", "شكرا")).toBe(0);
    expect(textSimilarity("   ", "شكرا")).toBe(0);
  });

  it("is symmetric", () => {
    const a = "مرحباً بك، كيف يمكنني مساعدتك اليوم؟";
    const b = "أهلاً وسهلاً، كيف أقدر أساعدك؟";
    expect(textSimilarity(a, b)).toBeCloseTo(textSimilarity(b, a), 10);
  });
});

describe("clusterSimilarTexts", () => {
  type Group = { text: string; count: number };

  // The plain definition: compare every group with every cluster in order.
  function compareEveryPair(groups: Group[]) {
    const clusters: Array<Group & { topCount: number }> = [];
    for (const { text, count } of groups) {
      const match = clusters.find((cluster) => textSimilarity(cluster.text, text) >= SIMILARITY_CLUSTER_THRESHOLD);
      if (!match) clusters.push({ text, count, topCount: count });
      else {
        match.count += count;
        if (count > match.topCount) Object.assign(match, { text, topCount: count });
      }
    }
    return clusters;
  }
  const cluster = (groups: Group[]) => clusterSimilarTexts(groups).map(({ text, count, topCount }) => ({ text, count, topCount }));

  it("gives the same clusters as comparing every pair", () => {
    let seed = 7;
    const random = (below: number) => Math.floor(((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * below);
    const words = ["شُكْراً", "شكرا", "أهلاً", "اهلا", "إلى", "الى", "على", "طلبكم", "الطلب", "مرحبـــا", "السعر", "ok", "OK", "a", "24", "!", ""];
    let merged = 0;
    for (let round = 0; round < 300; round++) {
      const groups = Array.from({ length: random(40) }, () => ({
        text: Array.from({ length: random(7) }, () => words[random(words.length)]).join(" "),
        count: 1 + random(4)
      }));
      const expected = compareEveryPair(groups);
      merged += groups.length - expected.length;
      expect(cluster(groups)).toEqual(expected);
    }
    expect(merged).toBeGreaterThan(1000);
  });

  it("joins a pair that scores exactly the threshold", () => {
    const groups = [{ text: "abcdef", count: 1 }, { text: "abcdefghijklmnopqrstuvwxyz0", count: 2 }];
    expect(textSimilarity(groups[0].text, groups[1].text)).toBe(SIMILARITY_CLUSTER_THRESHOLD);
    expect(cluster(groups)).toEqual([{ text: groups[1].text, count: 3, topCount: 2 }]);
  });
});
