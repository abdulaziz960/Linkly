/**
 * Local, dependency-free approximate text similarity - no external
 * embeddings API. Character-trigram cosine similarity is robust to word
 * reordering and minor spelling/dialect variation without needing a
 * stemmer, which is enough to cluster differently-worded Arabic phrasings
 * of the same reply without a real semantic model.
 */

// Harakat/tanwin (U+064B-U+065F), superscript alef (U+0670), tatweel (U+0640).
const ARABIC_DIACRITICS = /[ً-ٰٟـ]/g;
// Alef variants (hamza-above/below, madda) collapsed to bare alef; alef
// maksura collapsed to ya - both common orthographic variation, not meaning.
const ALEF_VARIANTS = /[أإآ]/g;
const ALEF_MAKSURA = /ى/g;

export function normalizeArabicText(value: string): string {
  return value
    .replace(ARABIC_DIACRITICS, "")
    .replace(ALEF_VARIANTS, "ا")
    .replace(ALEF_MAKSURA, "ي")
    .toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function charTrigramCounts(text: string): Map<string, number> {
  const normalized = normalizeArabicText(text);
  const counts = new Map<string, number>();
  if (normalized.length < 3) {
    if (normalized.length > 0) counts.set(normalized, 1);
    return counts;
  }

  for (let i = 0; i <= normalized.length - 3; i++) {
    const gram = normalized.slice(i, i + 3);
    counts.set(gram, (counts.get(gram) || 0) + 1);
  }
  return counts;
}

export type TextVector = { grams: Map<string, number>; magnitude: number };

/** Build once per text when comparing it with many others; building it is the expensive part of a comparison. */
export function textVector(text: string): TextVector {
  const grams = charTrigramCounts(text);
  let sumOfSquares = 0;
  for (const count of grams.values()) sumOfSquares += count * count;
  return { grams, magnitude: Math.sqrt(sumOfSquares) };
}

export function vectorSimilarity(a: TextVector, b: TextVector): number {
  let dotProduct = 0;
  for (const [gram, countA] of a.grams) {
    const countB = b.grams.get(gram);
    if (countB) dotProduct += countA * countB;
  }
  return dotProduct ? dotProduct / (a.magnitude * b.magnitude) : 0;
}

export function textSimilarity(a: string, b: string): number {
  return vectorSimilarity(textVector(a), textVector(b));
}

// Picked and validated against representative near-duplicate/unrelated
// Arabic phrase pairs in tests/text-similarity.test.ts - measured scores for
// genuinely unrelated phrases topped out around 0.26, while differently
// worded phrasings of the same reply scored 0.49 and up, so 0.4 sits in the
// gap with margin on both sides. Character-trigram similarity is a local
// heuristic, not true semantic matching - it catches reworded/misspelled
// variants that still share a lot of characters, not free paraphrases that
// swap out most of the vocabulary (e.g. a greeting using entirely different
// words scored only ~0.17 and will not cluster).
export const SIMILARITY_CLUSTER_THRESHOLD = 0.4;

export type TextCluster = { text: string; vector: TextVector; count: number; topCount: number };

/**
 * Puts each group in the first cluster whose representative text is similar enough, or in a new one.
 * A cluster's representative is its highest-count member (ties keep whichever was seen first), tracked
 * separately from the running total so a later, smaller group can never overwrite a bigger one.
 */
export function clusterSimilarTexts(groups: Iterable<{ text: string; count: number }>): TextCluster[] {
  const clusters: TextCluster[] = [];
  // Trigram -> cluster number -> its count there, so a group only meets the clusters it shares trigrams with.
  const index = new Map<string, Map<number, number>>();
  for (const { text, count } of groups) {
    const vector = textVector(text);
    const dotProducts = new Float64Array(clusters.length);
    for (const [gram, gramCount] of vector.grams) {
      index.get(gram)?.forEach((clusterCount, at) => { dotProducts[at] += gramCount * clusterCount; });
    }
    let at = clusters.findIndex((cluster, i) => dotProducts[i] / (cluster.vector.magnitude * vector.magnitude) >= SIMILARITY_CLUSTER_THRESHOLD);
    if (at < 0) {
      at = clusters.push({ text, vector, count, topCount: count }) - 1;
    } else {
      const cluster = clusters[at];
      cluster.count += count;
      if (count <= cluster.topCount) continue;
      for (const gram of cluster.vector.grams.keys()) index.get(gram)?.delete(at);
      Object.assign(cluster, { text, vector, topCount: count });
    }
    for (const [gram, gramCount] of vector.grams) {
      const inClusters = index.get(gram);
      if (inClusters) inClusters.set(at, gramCount);
      else index.set(gram, new Map([[at, gramCount]]));
    }
  }
  return clusters;
}
