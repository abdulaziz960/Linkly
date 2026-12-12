// Who the chat customers are, worked out from their paid orders: how often they come, what they spend, what they like
// and whether they are drifting away. Pure: no database, so the rules can be tested on their own.

export type InsightOrder = { phone: string; name: string; total: number; at: string; items: Array<{ name: string; quantity: number }> };

export type CustomerSegment = "new" | "active" | "regular" | "declining" | "stopped";
export type CustomerTier = "bronze" | "silver" | "gold";

export type CustomerInsight = {
  phone: string;
  name: string;
  orders: number;
  spent: number;
  average: number;
  favorite: string;
  firstAt: string;
  lastAt: string;
  daysSince: number;
  segment: CustomerSegment;
  tier: CustomerTier;
};

export type InsightRules = { stoppedDays: number; silverOrders: number; goldOrders: number };

const DAY = 86_400_000;

export function tierFor(orders: number, rules: InsightRules): CustomerTier {
  return orders >= rules.goldOrders ? "gold" : orders >= rules.silverOrders ? "silver" : "bronze";
}

/**
 * stopped: nothing for `stoppedDays`. declining: came at least 3 times and is now away more than twice their usual gap
 * (and at least a week). regular: 3 or more orders. new: one order. active: the rest.
 */
export function segmentFor(orders: number, daysSince: number, usualGapDays: number, stoppedDays: number): CustomerSegment {
  if (daysSince >= stoppedDays) return "stopped";
  if (orders >= 3 && daysSince >= 7 && daysSince > usualGapDays * 2) return "declining";
  if (orders >= 3) return "regular";
  return orders === 1 ? "new" : "active";
}

export function buildInsights(orders: InsightOrder[], rules: InsightRules, now = new Date()): CustomerInsight[] {
  const byPhone = new Map<string, InsightOrder[]>();
  for (const order of orders) {
    const phone = order.phone.replace(/\D/g, "").replace(/^00/, "");
    if (phone.length < 9) continue;
    byPhone.set(phone, [...(byPhone.get(phone) ?? []), order]);
  }
  return [...byPhone.entries()].map(([phone, list]) => {
    const sorted = [...list].sort((a, b) => a.at.localeCompare(b.at));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const spent = Math.round(sorted.reduce((sum, order) => sum + order.total, 0) * 100) / 100;
    const liked = new Map<string, number>();
    for (const order of sorted) for (const item of order.items) liked.set(item.name, (liked.get(item.name) ?? 0) + item.quantity);
    const favorite = [...liked.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
    const daysSince = Math.max(0, Math.floor((now.getTime() - Date.parse(last.at)) / DAY));
    const gap = sorted.length > 1 ? (Date.parse(last.at) - Date.parse(first.at)) / DAY / (sorted.length - 1) : 0;
    return {
      phone,
      name: [...sorted].reverse().find((order) => order.name.trim())?.name ?? "",
      orders: sorted.length,
      spent,
      average: Math.round((spent / sorted.length) * 100) / 100,
      favorite,
      firstAt: first.at,
      lastAt: last.at,
      daysSince,
      segment: segmentFor(sorted.length, daysSince, gap, rules.stoppedDays),
      tier: tierFor(sorted.length, rules)
    };
  }).sort((a, b) => b.spent - a.spent);
}

/** Customers ordering in each of the last `months` months, split into first-timers and returning ones. */
export function monthlyRetention(orders: InsightOrder[], months = 6, now = new Date()): Array<{ month: string; newCustomers: number; returning: number }> {
  const riyadhMonth = (iso: string | number) => new Date(new Date(iso).getTime() + 3 * 3_600_000).toISOString().slice(0, 7);
  const firstMonth = new Map<string, string>();
  const seen = new Map<string, Set<string>>();
  for (const order of [...orders].sort((a, b) => a.at.localeCompare(b.at))) {
    const phone = order.phone.replace(/\D/g, "");
    const month = riyadhMonth(order.at);
    if (!firstMonth.has(phone)) firstMonth.set(phone, month);
    if (!seen.has(month)) seen.set(month, new Set());
    seen.get(month)!.add(phone);
  }
  const current = new Date(`${riyadhMonth(now.getTime())}-01T00:00:00Z`);
  return Array.from({ length: months }, (_, index) => {
    const date = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - (months - 1 - index), 1));
    const month = date.toISOString().slice(0, 7);
    const phones = [...(seen.get(month) ?? [])];
    const fresh = phones.filter((phone) => firstMonth.get(phone) === month).length;
    return { month, newCustomers: fresh, returning: phones.length - fresh };
  });
}
