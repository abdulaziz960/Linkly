// The cars a showroom offers on its order form: each with its trim, price and colours. Pure (no database), shared by
// the form, the dashboard and the server. Choices only - Linkly keeps no stock or quantities.

export type CarItem = { name: string; trim: string; price: string; colors: string[] };

export const MAX_CAR_ITEMS = 200;
const MAX_COLORS = 20;

const text = (value: unknown, max: number) => (typeof value === "string" || typeof value === "number" ? String(value).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "");

export const cleanTrim = (value: unknown) => text(value, 60);
export const cleanColor = (value: unknown) => text(value, 40);

/** A price as plain digits ("118000"), from "118,000 ريال" or Arabic digits; "" when there is none. */
export function cleanPrice(value: unknown): string {
  const western = text(value, 40).replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
  // Halalas are dropped: a car's price is quoted in whole riyals.
  const digits = western.replace(/[,٬\s]/g, "").match(/\d+/)?.[0] ?? "";
  const number = Number(digits.slice(0, 10));
  return number > 0 && number <= 100_000_000 ? String(number) : "";
}

export function formatPrice(price: string): string {
  return price ? `${Number(price).toLocaleString("en-US")} ريال` : "";
}

/** Colours written in one box, separated by commas (Arabic or English) or slashes. */
export function splitColors(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,،/\n]/) : [];
  return [...new Set(parts.map(cleanColor).filter(Boolean))].slice(0, MAX_COLORS);
}

/** The saved list: rows without a car name are dropped, and a car and trim appear once. */
export function cleanCarItems(value: unknown): CarItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const items: CarItem[] = [];
  for (const row of value) {
    const entry = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
    const name = text(entry.name, 120);
    const trim = cleanTrim(entry.trim);
    const key = `${name}\n${trim}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    items.push({ name, trim, price: cleanPrice(entry.price), colors: splitColors(entry.colors) });
    if (items.length === MAX_CAR_ITEMS) break;
  }
  return items;
}

export const carNames = (items: CarItem[]) => [...new Set(items.map((item) => item.name))];

/** The row meant by a car and trim; a car listed once needs no trim to be named. */
export function findCarItem(items: CarItem[], name: string, trim: string): CarItem | null {
  const rows = items.filter((item) => item.name === name);
  return rows.find((item) => item.trim === trim) ?? (!trim && rows.length === 1 ? rows[0]! : null);
}

/** "GLE · أبيض · 118,000 ريال" - what is known beyond the car's name. */
export const carDetails = (order: { trim: string; color: string; price: string }) => [order.trim, order.color, formatPrice(order.price)].filter(Boolean).join(" · ");
