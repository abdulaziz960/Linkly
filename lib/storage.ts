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

/** The most that can be bought in one payment. */
export const MAX_EXTRA_GB = 1000;

/** What a storage payment adds, as written on the payment when it was made. */
export function storageOrderOf(metadataJson: string | null | undefined): { gb: number; monthlyHalalas: number } {
  try {
    const meta = JSON.parse(metadataJson || "{}") as { storage_gb?: unknown; storage_monthly_halalas?: unknown };
    const gb = Number(meta.storage_gb);
    const monthlyHalalas = Number(meta.storage_monthly_halalas);
    return Number.isInteger(gb) && gb > 0 && Number.isInteger(monthlyHalalas) && monthlyHalalas > 0 ? { gb, monthlyHalalas } : { gb: 0, monthlyHalalas: 0 };
  } catch {
    return { gb: 0, monthlyHalalas: 0 };
  }
}

/** Days from today to the end of the paid period. */
export const daysUntil = (date: string, now = new Date()) => Math.max(0, Math.ceil((Date.parse(date.slice(0, 10)) - Date.parse(now.toISOString().slice(0, 10))) / 86_400_000));

/** A monthly price's share of the days left, in riyals before tax; never under the gateway's smallest charge of one riyal. */
export const proratedStorageSar = (monthlySar: number, renewalAt: string, now = new Date()) =>
  Math.max(1, Math.round(monthlySar * (daysUntil(renewalAt, now) / (365 / 12)) * 100) / 100);

/** The size an account has: its package's, plus the extra it rents. A package with no size set has no limit, bought or not. */
export const effectiveCapacityGb = (planGb: number, extraGb: number) => (planGb > 0 ? Math.round((planGb + extraGb) * 10) / 10 : 0);
