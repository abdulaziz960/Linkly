import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { canAccessPath } from "../lib/admin-permissions";
import { fromOwnPage, mayCountVisit, networkAddress } from "../lib/visit-guard";
import { cityName, countedPath, describeAgent, isBot, pageName, visitChange, visitPeriod, visitPlace, visitSource } from "../lib/visits";

const testDbPath = join(process.cwd(), "tests", ".tmp-site-visits.db");
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

let user: { id: string; isPlatformAdmin: number } | null = null;
vi.mock("../lib/auth", () => ({ getCurrentUser: async () => user }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});
afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(testDbPath + suffix)) unlinkSync(testDbPath + suffix);
});

describe("which views count", () => {
  it("keeps public pages only, never private codes or query strings", () => {
    expect(countedPath("/")).toBe("/");
    expect(countedPath("/pricing/?token=secret#x")).toBe("/pricing");
    expect(countedPath("/en/solutions/clinics")).toBe("/en/solutions/clinics");
    expect(countedPath("/blog/%D9%88%D8%A7%D8%AA%D8%B3%D8%A7%D8%A8")).toBe("/blog/واتساب");
    for (const path of ["/login", "/dashboard", "/linkly-admin007/clients", "/q/secret-token", "/q/secret-token/pay", "/order/AB12", "/activate", "/billing/pay/1", "/join-workspace", "/blog/a/b", "/blog/<script>", "/constructor", "pricing", "/%E0%A4%A", null, 5]) expect(countedPath(path)).toBeNull();
    expect(pageName("/en")).toBe("الرئيسية (إنجليزي)");
    expect(pageName("/blog/x")).toBe("/blog/x");
  });

  it("tells robots from people", () => {
    for (const agent of ["", "curl/8.4.0", "WhatsApp/2.23", GOOGLEBOT, `${WINDOWS} HeadlessChrome/131`, "Mozilla/5.0 (compatible; AhrefsBot/7.0)"]) expect(isBot(agent)).toBe(true);
    for (const agent of [IPHONE, WINDOWS, "Mozilla/5.0 (Linux; Android 13; CUBOT P80) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36"]) expect(isBot(agent)).toBe(false);
  });

  it("describes the device, the source and the place", () => {
    expect(describeAgent(IPHONE)).toEqual({ device: "mobile", browser: "safari", os: "ios", app: "" });
    expect(describeAgent(WINDOWS)).toMatchObject({ device: "desktop", browser: "chrome", os: "windows" });
    expect(describeAgent(`${WINDOWS} Edg/131.0`).browser).toBe("edge");
    expect(describeAgent("Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 SamsungBrowser/26.0 Chrome/122.0 Safari/537.36")).toMatchObject({ device: "tablet", browser: "samsung", os: "android" });

    const ownHost = "linklysa.io";
    expect(visitSource({ ownHost, referrer: "https://www.google.com.sa/" })).toBe("google");
    expect(visitSource({ ownHost, referrer: "https://t.co/abc" })).toBe("x");
    expect(visitSource({ ownHost, referrer: "https://notx.com/a?private=1" })).toBe("notx.com");
    expect(visitSource({ ownHost, referrer: "https://linklysa.io/pricing" })).toBe("direct");
    expect(visitSource({ ownHost, referrer: "", app: "snapchat" })).toBe("snapchat");
    expect(visitSource({ ownHost, referrer: "https://google.com", utm: "ig" })).toBe("instagram");
    expect(visitSource({ ownHost, referrer: "not a url", utm: "<b>" })).toBe("direct");

    expect(visitPlace(new Headers({ "x-linkly-country": "SA", "x-linkly-city": "Riyadh" }))).toEqual({ country: "SA", city: "Riyadh" });
    expect(visitPlace(new Headers({ "x-linkly-country": "<x>", "x-linkly-city": "{client_city}" }))).toEqual({ country: "", city: "" });
    expect([cityName("Riyadh"), cityName("Al Khobar"), cityName("Ha'il"), cityName("Mountain View")]).toEqual(["الرياض", "الخبر", "حائل", "Mountain View"]);
  });
});

describe("the dates of a report", () => {
  const now = new Date("2026-12-25T09:00:00.000Z"); // noon in Riyadh
  it("compares the same length of time, up to the same moment", () => {
    expect(visitPeriod({ range: "7d" }, now)).toMatchObject({ from: "2026-12-19", to: "2026-12-25", days: 7, start: "2026-12-18T21:00:00.000Z", end: "2026-12-25T09:00:00.001Z", previousStart: "2026-12-11T21:00:00.000Z", previousEnd: "2026-12-18T09:00:00.001Z" });
    expect(visitPeriod({ from: "2026-12-01", to: "2026-12-10" }, now)).toMatchObject({ range: "custom", days: 10, end: "2026-12-10T21:00:00.000Z" });
  });
  it("turns each quick choice into Riyadh days", () => {
    const span = (query: object, at = now) => { const { range, from, to, days } = visitPeriod(query, at); return [range, from, to, days]; };
    expect(span({ range: "today" })).toEqual(["today", "2026-12-25", "2026-12-25", 1]);
    expect(span({ range: "yesterday" })).toEqual(["yesterday", "2026-12-24", "2026-12-24", 1]);
    expect(span({ range: "month" })).toEqual(["month", "2026-12-01", "2026-12-25", 25]);
    expect(span({ range: "last-month" })).toEqual(["last-month", "2026-11-01", "2026-11-30", 30]);
    expect(span({ range: "last-month" }, new Date("2027-01-05T09:00:00Z"))).toEqual(["last-month", "2026-12-01", "2026-12-31", 31]);
    // 21:00 UTC is midnight in Riyadh: the day and the month change there, not at UTC midnight.
    expect(span({ range: "today" }, new Date("2026-12-31T20:59:59Z"))[1]).toBe("2026-12-31");
    expect(span({ range: "month" }, new Date("2026-12-31T21:00:00Z"))).toEqual(["month", "2027-01-01", "2027-01-01", 1]);
  });
  it("covers one chosen day from midnight to midnight, against the day before", () => {
    expect(visitPeriod({ day: "2026-12-10" }, now)).toMatchObject({ range: "day", days: 1, start: "2026-12-09T21:00:00.000Z", end: "2026-12-10T21:00:00.000Z", previousStart: "2026-12-08T21:00:00.000Z", previousEnd: "2026-12-09T21:00:00.000Z" });
    expect(visitPeriod({ day: "2026-12-26" }, now).range).toBe("30d"); // tomorrow
  });
  it("falls back to 30 days and keeps custom dates within bounds", () => {
    for (const query of [{}, { range: "x" }, { from: "2026-12-10", to: "2026-12-01" }, { from: "2026-02-31", to: "2026-03-02" }, { from: "2027-01-01", to: "2027-01-02" }]) expect(visitPeriod(query, now)).toMatchObject({ range: "30d", days: 30 });
    expect(visitPeriod({ from: "2020-01-01", to: "2030-01-01" }, now)).toMatchObject({ to: "2026-12-25", days: 366 });
    expect([visitChange(150, 100), visitChange(5, 0)]).toEqual([50, null]);
  });
});

describe("protection of the public counter", () => {
  it("limits one address, then everyone together", () => {
    const at = Date.parse("2030-01-01T00:00:00Z");
    expect(Array.from({ length: 61 }, () => mayCountVisit("a", at)).filter(Boolean)).toHaveLength(60);
    expect(mayCountVisit("b", at)).toBe(true);
    expect(mayCountVisit("a", at + 60_000)).toBe(true);
    expect(Array.from({ length: 700 }, (_, index) => mayCountVisit(`n${index}`, at + 120_000)).filter(Boolean)).toHaveLength(600);
  });
  it("ignores a made-up address at the start of the list, and other sites", () => {
    expect(networkAddress(new Headers({ "x-forwarded-for": "9.9.9.9, 1.1.1.1, 2.2.2.2" }))).toBe("1.1.1.1,2.2.2.2");
    expect(fromOwnPage(new Headers({ "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(fromOwnPage(new Headers({ origin: "https://linklysa.io", host: "linklysa.io" }))).toBe(true);
    expect(fromOwnPage(new Headers({ origin: "https://evil.example", host: "linklysa.io" }))).toBe(false);
    expect(fromOwnPage(new Headers())).toBe(false);
  });
});

describe("counting and totals", () => {
  const send = async (body: unknown, headers: Record<string, string> = {}) => {
    const { POST } = await import("../app/api/visit/route");
    return POST(new NextRequest("https://linklysa.io/api/visit", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "sec-fetch-site": "same-origin", host: "linklysa.io", "user-agent": IPHONE, "x-forwarded-for": "203.0.113.7, 34.0.0.1", ...headers } }));
  };
  beforeEach(async () => {
    const { ensureSchema } = await import("../lib/database");
    const { prisma } = await import("../lib/prisma");
    await ensureSchema();
    await prisma.siteVisit.deleteMany();
  });

  it("saves a view without the address, and groups a visitor's pages into one visit", async () => {
    const { prisma } = await import("../lib/prisma");
    expect((await send({ path: "/pricing?a=1", referrer: "https://www.google.com/" }, { "x-linkly-country": "SA", "x-linkly-city": "Jeddah" })).status).toBe(204);
    await send({ path: "/signup" });
    await send({ path: "/" }, { "x-forwarded-for": "198.51.100.4, 34.0.0.1" });
    const rows = await prisma.siteVisit.findMany({ orderBy: { at: "asc" } });
    expect(rows.map((row) => [row.path, row.entry])).toEqual([["/pricing", 1], ["/signup", 0], ["/", 1]]);
    expect(rows[0]).toMatchObject({ source: "google", country: "SA", city: "Jeddah", device: "mobile", browser: "safari", os: "ios" });
    expect(rows[1].visitor).toBe(rows[0].visitor);
    expect(rows[2].visitor).not.toBe(rows[0].visitor);
    expect(JSON.stringify(rows)).not.toMatch(/203\.0\.113|198\.51\.100/);
  });

  it("does not count robots, refusals, other sites, private pages or broken requests", async () => {
    const { prisma } = await import("../lib/prisma");
    await send({ path: "/" }, { "user-agent": GOOGLEBOT });
    await send({ path: "/" }, { cookie: "linkly_consent=rejected" });
    await send({ path: "/" }, { "sec-fetch-site": "cross-site" });
    await send({ path: "/q/secret" });
    await send("not json");
    expect((await send({ path: "/", referrer: "x".repeat(5000) })).status).toBe(413);
    expect(await prisma.siteVisit.count()).toBe(0);
  });

  it("replaces the daily secret, so a visitor cannot be followed to the next day", async () => {
    const { recordVisit } = await import("../lib/visit-store");
    const { prisma } = await import("../lib/prisma");
    const visit = { address: "203.0.113.7", agent: IPHONE, path: "/", source: "direct", country: "", city: "", device: "mobile", browser: "safari", os: "ios" };
    await recordVisit(visit, new Date("2099-01-01T10:00:00Z"));
    await recordVisit(visit, new Date("2099-01-02T10:00:00Z"));
    const rows = await prisma.siteVisit.findMany({ orderBy: { at: "asc" } });
    expect(rows[0].visitor).not.toBe(rows[1].visitor);
    expect(await prisma.siteVisitSalt.findMany({ select: { day: true } })).toEqual([{ day: "2099-01-02" }]);
  });

  it("adds up a period and the one before it", async () => {
    const { loadVisitReport } = await import("../lib/visit-store");
    const { prisma } = await import("../lib/prisma");
    const now = new Date("2026-12-25T09:00:00.000Z");
    const row = (id: string, at: string, visitor: string, entry: number, patch = {}) => ({ id, at, day: new Date(Date.parse(at) + 10_800_000).toISOString().slice(0, 10), hour: new Date(Date.parse(at) + 10_800_000).getUTCHours(), visitor, entry, path: "/", source: "direct", country: "SA", city: "Riyadh", device: "mobile", browser: "safari", os: "ios", ...patch });
    await prisma.siteVisit.createMany({ data: [
      row("old", "2026-12-01T08:00:00.000Z", "o", 1),
      row("p1", "2026-12-18T08:00:00.000Z", "p", 1),
      row("p-late", "2026-12-18T12:00:00.000Z", "p2", 1), // after noon on the last previous day: outside both periods
      row("a1", "2026-12-24T22:00:00.000Z", "a", 1), // already the 25th in Riyadh
      row("a2", "2026-12-24T22:05:00.000Z", "a", 0, { path: "/pricing" }),
      row("a3", "2026-12-25T08:58:00.000Z", "a", 1, { path: "/pricing" }),
      row("b1", "2026-12-20T08:00:00.000Z", "b", 1, { device: "desktop", city: "", country: "", source: "google" }),
      row("c1", "2026-12-20T08:00:00.000Z", "c", 1, { city: "", country: "SA" })
    ] });
    const week = await loadVisitReport(visitPeriod({ range: "7d" }, now), now);
    expect(week.totals).toEqual({ visits: 4, visitors: 3, views: 5 });
    expect(week.previous).toEqual({ visits: 1, visitors: 1, views: 1 });
    expect(week).toMatchObject({ comparable: true });
    expect(week.timeline.map((point) => point.current?.visits)).toEqual([0, 2, 0, 0, 0, 0, 2]);
    expect(week.timeline[6].previous.visits).toBe(1);
    expect(week.pages).toEqual([{ name: "/", count: 3 }, { name: "/pricing", count: 2 }]);
    expect(week.cities).toEqual([{ name: "", country: "", count: 2 }, { name: "Riyadh", country: "SA", count: 2 }]);
    expect(week.countries).toEqual([{ name: "SA", count: 3 }, { name: "", count: 1 }]);
    expect(week.devices).toEqual([{ name: "mobile", count: 3 }, { name: "desktop", count: 1 }]);
    expect(week.hours[1]).toBe(2);

    const today = await loadVisitReport(visitPeriod({ range: "today" }, now), now);
    expect(today.totals).toEqual({ visits: 2, visitors: 1, views: 3 }); // one person, two visits
    expect(today.timeline).toHaveLength(24);
    expect([today.timeline[12].current, today.timeline[13].current]).toEqual([{ visits: 0, visitors: 0, views: 0 }, null]);

    const month = await loadVisitReport(visitPeriod({ range: "30d" }, now), now);
    expect(month.comparable).toBe(false); // counting began inside the period
    expect(month.timeline.slice(3, 6).map((point) => point.current?.visits ?? null)).toEqual([null, null, 1]); // 1 December
  });

  it("counts who is on the site now once each, on the page they opened last", async () => {
    const { loadVisitorsNow } = await import("../lib/visit-store");
    const { prisma } = await import("../lib/prisma");
    const { GET } = await import("../app/api/admin/visits/now/route");
    const now = new Date();
    const row = (id: string, minutesAgo: number, visitor: string, path: string) => ({ id, at: new Date(now.getTime() - minutesAgo * 60_000).toISOString(), day: "", hour: 0, visitor, path });
    await prisma.siteVisit.createMany({ data: [row("1", 4, "a", "/"), row("2", 1, "a", "/pricing"), row("3", 2, "b", "/pricing"), row("4", 3, "c", "/faq"), row("5", 6, "gone", "/")] });
    const live = { visitors: 3, pages: [{ name: "/pricing", count: 2 }, { name: "/faq", count: 1 }] };
    expect(await loadVisitorsNow(now)).toEqual(live);

    user = null;
    expect((await GET()).status).toBe(403);
    user = { id: "customer", isPlatformAdmin: 0 };
    expect((await GET()).status).toBe(403);
    user = { id: "live-accountant", isPlatformAdmin: 1 };
    await prisma.platformAdminPermission.create({ data: { userId: "live-accountant", permissions: "billing", updatedAt: "", updatedBy: "" } });
    expect((await GET()).status).toBe(403);
    user = { id: "live-writer", isPlatformAdmin: 1 };
    await prisma.platformAdminPermission.create({ data: { userId: "live-writer", permissions: "content", updatedAt: "", updatedBy: "" } });
    expect((await (await GET()).json()).data).toEqual(live);
  });

  it("reports nothing, not invented numbers, before the first visit", async () => {
    const { loadVisitReport } = await import("../lib/visit-store");
    expect(await loadVisitReport(visitPeriod({}, new Date()))).toMatchObject({ since: null, comparable: false, totals: { visits: 0, visitors: 0, views: 0 }, pages: [], cities: [] });
  });
});

describe("who may open the page", () => {
  it("is for platform team members with content or technical access", async () => {
    const path = "/linkly-admin007/analytics";
    expect([canAccessPath(["content"], path), canAccessPath(["tech"], path), canAccessPath(["billing", "clients", "support"], path)]).toEqual([true, true, false]);

    const { default: Page } = await import("../app/linkly-admin007/analytics/page");
    const { prisma } = await import("../lib/prisma");
    const open = () => Page({ searchParams: Promise.resolve({}) });
    user = null;
    await expect(open()).rejects.toThrow("redirect:/login");
    user = { id: "customer", isPlatformAdmin: 0 };
    await expect(open()).rejects.toThrow("redirect:/dashboard");
    user = { id: "accountant", isPlatformAdmin: 1 };
    await prisma.platformAdminPermission.create({ data: { userId: "accountant", permissions: "billing", updatedAt: "", updatedBy: "" } });
    expect((await open()).props).toMatchObject({ kind: "denied" });
    user = { id: "manager", isPlatformAdmin: 1 };
    expect((await open()).props.kind).toBeUndefined();
  });
});
