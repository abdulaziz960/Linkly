// What each client's files take up. Shared by the server (measuring) and the pages (showing).
// This measures and shows only: nothing is blocked when a client passes the size set for their package.

export const STORAGE_KINDS = ["chats", "campaigns", "catalog", "automation", "other"] as const;
export type StorageKind = (typeof STORAGE_KINDS)[number];
export type StorageBreakdown = Record<StorageKind, number>;

export const STORAGE_KIND_LABELS: Record<StorageKind, { ar: string; en: string }> = {
  chats: { ar: "المحادثات", en: "Conversations" },
  campaigns: { ar: "الحملات والقوالب", en: "Campaigns and templates" },
  catalog: { ar: "صور المنتجات", en: "Product pictures" },
  automation: { ar: "الأتمتة", en: "Automations" },
  other: { ar: "أخرى", en: "Other" }
};

export const emptyBreakdown = (): StorageBreakdown => ({ chats: 0, campaigns: 0, catalog: 0, automation: 0, other: 0 });
export const totalBytes = (breakdown: StorageBreakdown) => STORAGE_KINDS.reduce((sum, kind) => sum + breakdown[kind], 0);

export const GB = 1024 ** 3;

/** "2.8 جيجا": the largest unit that keeps the number readable. */
export function formatBytes(bytes: number, lang: "ar" | "en" = "ar"): string {
  const units = lang === "ar" ? ["كيلو", "ميجا", "جيجا"] : ["KB", "MB", "GB"];
  if (bytes <= 0) return `0 ${units[1]}`;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  const shown = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${shown || 0.1} ${units[unit]}`;
}

export type StorageLevel = "ok" | "near" | "over";

/** How full a client is against the size set for their package; null when no size is set. */
export function storageMeter(used: number, capacityGb: number): { percent: number; level: StorageLevel } | null {
  if (!(capacityGb > 0)) return null;
  const ratio = used / (capacityGb * GB);
  return { percent: used > 0 ? Math.max(1, Math.round(ratio * 100)) : 0, level: ratio >= 1 ? "over" : ratio >= 0.8 ? "near" : "ok" };
}
