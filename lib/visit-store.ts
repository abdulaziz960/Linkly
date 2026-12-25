import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { ensureSchema } from "./database";
import { prisma } from "./prisma";
import { DAY_MS, dayOf, hourOf, NOW_MINUTES, shiftDay, type VisitPeriod } from "./visits";

/** A visit ends after this much quiet; the next page opened starts a new one. */
const VISIT_GAP_MS = 30 * 60_000;
/** Two full years, so a year can still be compared with the one before it. */
const KEEP_DAYS = 760;

let todaysSalt: { day: string; salt: string } | null = null;

/** One random secret per day, shared by every server through the database. Older ones are deleted for good. */
async function saltFor(day: string) {
  if (todaysSalt?.day === day) return todaysSalt.salt;
  await prisma.$executeRaw`INSERT INTO site_visit_salts (day, salt) VALUES (${day}, ${randomBytes(32).toString("hex")}) ON CONFLICT (day) DO NOTHING`;
  const { salt } = await prisma.siteVisitSalt.findUniqueOrThrow({ where: { day } });
  todaysSalt = { day, salt };
  await prisma.siteVisitSalt.deleteMany({ where: { day: { lt: day } } });
  await prisma.siteVisit.deleteMany({ where: { at: { lt: new Date(Date.now() - KEEP_DAYS * DAY_MS).toISOString() } } });
  return salt;
}

export type VisitInput = { address: string; agent: string; path: string; source: string; country: string; city: string; device: string; browser: string; os: string };

/** Saves one page view. The visitor's network address is used here to tell visitors apart for the day, and is not kept. */
export async function recordVisit({ address, agent, ...visit }: VisitInput, now = new Date()) {
  await ensureSchema();
  const day = dayOf(now);
  const visitor = createHmac("sha256", await saltFor(day)).update(`${address}\n${agent}`).digest("hex").slice(0, 20);
  const recent = await prisma.siteVisit.findFirst({ where: { visitor, at: { gte: new Date(now.getTime() - VISIT_GAP_MS).toISOString() } }, select: { id: true } });
  await prisma.siteVisit.create({ data: { id: randomUUID(), at: now.toISOString(), day, hour: hourOf(now), visitor, entry: recent ? 0 : 1, ...visit } });
}

export type VisitTotals = { visits: number; visitors: number; views: number };
export type VisitCount = { name: string; count: number };
export type VisitReport = {
  period: VisitPeriod;
  /** When counting started; null before the first visit. */
  since: string | null;
  /** False when counting started after the previous period began, so a comparison would mislead. */
  comparable: boolean;
  totals: VisitTotals;
  previous: VisitTotals;
  /** One entry per day, or per hour for a single day. "current" is null for hours that have not come yet and days before counting began. */
  timeline: { label: string; current: VisitTotals | null; previous: VisitTotals }[];
  /** The lists hold the ten highest. */
  pages: VisitCount[];
  sources: VisitCount[];
  countries: VisitCount[];
  cities: (VisitCount & { country: string })[];
  devices: VisitCount[];
  browsers: VisitCount[];
  systems: VisitCount[];
  /** Page views in each hour of the day, 0-23. */
  hours: number[];
};

export type VisitorsNow = { visitors: number; pages: VisitCount[] };

/** Everyone who opened a page in the last few minutes, once each however many tabs they have, and the page they opened last. */
export async function loadVisitorsNow(now = new Date()): Promise<VisitorsNow> {
  await ensureSchema();
  const rows = await prisma.siteVisit.findMany({
    where: { at: { gte: new Date(now.getTime() - NOW_MINUTES * 60_000).toISOString(), lte: now.toISOString() } },
    orderBy: { at: "asc" }, select: { visitor: true, path: true }
  });
  const lastPage = new Map(rows.map((row) => [row.visitor, row.path]));
  const pages = new Map<string, number>();
  for (const path of lastPage.values()) pages.set(path, (pages.get(path) ?? 0) + 1);
  return { visitors: lastPage.size, pages: [...pages].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 5) };
}

type Bucket = { bucket: string | number; views: bigint | number; visits: bigint | number; visitors: bigint | number };
const none = (): VisitTotals => ({ visits: 0, visitors: 0, views: 0 });

async function buckets(hourly: boolean, start: string, end: string) {
  const rows = hourly
    ? await prisma.$queryRaw<Bucket[]>`SELECT hour AS bucket, COUNT(*) AS views, SUM(entry) AS visits, COUNT(DISTINCT visitor) AS visitors FROM site_visits WHERE at >= ${start} AND at < ${end} GROUP BY hour`
    : await prisma.$queryRaw<Bucket[]>`SELECT day AS bucket, COUNT(*) AS views, SUM(entry) AS visits, COUNT(DISTINCT visitor) AS visitors FROM site_visits WHERE at >= ${start} AND at < ${end} GROUP BY day`;
  return new Map(rows.map((row) => [String(row.bucket), { visits: Number(row.visits), visitors: Number(row.visitors), views: Number(row.views) }]));
}

const totalOf = (rows: Iterable<VisitTotals>) => {
  const total = none();
  for (const row of rows) { total.visits += row.visits; total.visitors += row.visitors; total.views += row.views; }
  return total;
};

/** Everything the analytics page shows for a period. Visitors are counted once a day: the daily code cannot link days. */
export async function loadVisitReport(period: VisitPeriod, now = new Date()): Promise<VisitReport> {
  await ensureSchema();
  const hourly = period.days === 1;
  const within = { at: { gte: period.start, lt: period.end } };
  const started = { ...within, entry: 1 };
  const count = { _count: { _all: true } } as const;

  const first = await prisma.siteVisit.findFirst({ orderBy: { at: "asc" }, select: { at: true } });
  const [current, previous] = await Promise.all([buckets(hourly, period.start, period.end), buckets(hourly, period.previousStart, period.previousEnd)]);
  const [pages, sources, places, devices] = await Promise.all([
    prisma.siteVisit.groupBy({ by: ["path"], where: within, ...count }),
    prisma.siteVisit.groupBy({ by: ["source"], where: started, ...count }),
    prisma.siteVisit.groupBy({ by: ["country", "city"], where: started, ...count }),
    prisma.siteVisit.groupBy({ by: ["device"], where: started, ...count })
  ]);
  const [browsers, systems, hourRows] = await Promise.all([
    prisma.siteVisit.groupBy({ by: ["browser"], where: started, ...count }),
    prisma.siteVisit.groupBy({ by: ["os"], where: started, ...count }),
    prisma.siteVisit.groupBy({ by: ["hour"], where: within, ...count })
  ]);

  // A single day's visitors are counted over the day itself; adding up its hours would count a long stay twice.
  const totals = totalOf(current.values());
  const before = totalOf(previous.values());
  if (hourly) {
    const [today, earlier] = await Promise.all([buckets(false, period.start, period.end), buckets(false, period.previousStart, period.previousEnd)]);
    totals.visitors = totalOf(today.values()).visitors;
    before.visitors = totalOf(earlier.values()).visitors;
  }

  const ranked = <T extends VisitCount>(rows: T[]) => rows.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 10);
  const countries = new Map<string, number>();
  const cities = new Map<string, VisitCount & { country: string }>();
  for (const row of places) {
    const amount = row._count._all;
    countries.set(row.country, (countries.get(row.country) ?? 0) + amount);
    // Visits without a known city make one line, whatever their country.
    const key = row.city ? `${row.city}|${row.country}` : "";
    const city = cities.get(key) ?? { name: row.city, country: row.city ? row.country : "", count: 0 };
    city.count += amount;
    cities.set(key, city);
  }
  const hours = Array.from({ length: 24 }, () => 0);
  for (const row of hourRows) hours[row.hour] = row._count._all;

  const lastHour = period.to === dayOf(now) ? hourOf(now) : 23;
  // Days before counting began are unknown, not zero.
  const firstDay = first ? dayOf(Date.parse(first.at)) : "";
  const timeline = hourly
    ? hours.map((_, hour) => ({ label: String(hour), current: hour <= lastHour ? current.get(String(hour)) ?? none() : null, previous: previous.get(String(hour)) ?? none() }))
    : Array.from({ length: period.days }, (_, index) => {
        const day = shiftDay(period.from, index);
        return { label: day, current: day < firstDay ? null : current.get(day) ?? none(), previous: previous.get(shiftDay(day, -period.days)) ?? none() };
      });

  return {
    period, since: first?.at ?? null, comparable: Boolean(first && first.at <= period.previousStart), totals, previous: before, timeline,
    pages: ranked(pages.map((row) => ({ name: row.path, count: row._count._all }))),
    sources: ranked(sources.map((row) => ({ name: row.source, count: row._count._all }))),
    countries: ranked([...countries].map(([name, amount]) => ({ name, count: amount }))),
    cities: ranked([...cities.values()]),
    devices: ranked(devices.map((row) => ({ name: row.device, count: row._count._all }))),
    browsers: ranked(browsers.map((row) => ({ name: row.browser, count: row._count._all }))),
    systems: ranked(systems.map((row) => ({ name: row.os, count: row._count._all }))),
    hours
  };
}
