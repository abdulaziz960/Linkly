import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import BillingClient from "../app/billing/BillingClient";
import { activityComparisonRows, activityPlanItems, defaultCardText } from "../lib/activity-pricing";
import { BUSINESS_ACTIVITIES } from "../lib/business-activity";
import { PLAN_ORDER, REGULAR_PLAN, SMALL_ORG_PLAN, isViewLockedForPlan } from "../lib/plan-access";
import { EMPTY_DISPLAY, NO_FEATURED, billingPlanName, isFeaturedPlan, itemsKey, shownActivity, shownPlanName, visibleActivities, type PricingDisplay } from "../lib/pricing-display";

const testDbPath = join(process.cwd(), "tests", ".tmp-pricing-display.db");

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

const plan = (name: string, extra: Record<string, unknown> = {}) => ({ id: name, name, monthlyPrice: 349, employeeLimit: 5, allowedChannels: "whatsapp,instagram", messageQuota: 1000, ...extra });
const change = (patch: Partial<PricingDisplay>): PricingDisplay => ({ ...EMPTY_DISPLAY, ...patch });
const renamed = change({ plans: { [REGULAR_PLAN]: { nameAr: "الانطلاقة", nameEn: "Launch", audienceAr: "", audienceEn: "" } } });

describe("how packages are shown", () => {
  it("with nothing changed, every card reads exactly as the built-in one", () => {
    for (const activity of BUSINESS_ACTIVITIES) {
      for (const name of [...PLAN_ORDER, "باقة مضافة"]) {
        for (const lang of ["ar", "en"] as const) expect(activityPlanItems(activity, plan(name), lang, EMPTY_DISPLAY)).toEqual(activityPlanItems(activity, plan(name), lang));
      }
      expect(activityComparisonRows(activity, EMPTY_DISPLAY)).toEqual(activityComparisonRows(activity));
    }
    expect(visibleActivities(EMPTY_DISPLAY)).toEqual([...BUSINESS_ACTIVITIES]);
  });

  it("a renamed plan shows its new name, also in the next plan's \"everything in\" line, without touching its permissions", () => {
    expect(shownPlanName(REGULAR_PLAN, "ar", renamed)).toBe("الانطلاقة");
    expect(billingPlanName(REGULAR_PLAN, "en", renamed)).toBe("Launch");
    expect(billingPlanName(SMALL_ORG_PLAN, "en", renamed)).toBe("Small Enterprises plan");
    expect(activityPlanItems("clinic", plan(SMALL_ORG_PLAN), "ar", renamed)).toContain("كل ما في الانطلاقة، ومعه:");
    // Permissions are keyed by the stored name, which stays as it was.
    expect(isViewLockedForPlan(REGULAR_PLAN, "campaigns")).toBe(false);
  });

  it("rewritten bullets replace the descriptive ones and keep the lines made from the live plan", () => {
    const built = activityPlanItems("clinic", plan(SMALL_ORG_PLAN), "ar");
    const display = change({ items: { [itemsKey("clinic", SMALL_ORG_PLAN)]: { ar: ["ميزة أولى", "ميزة ثانية"], en: [] } } });
    const items = activityPlanItems("clinic", plan(SMALL_ORG_PLAN), "ar", display);
    expect(items.slice(0, 4)).toEqual([built[0], built[1], "ميزة أولى", "ميزة ثانية"]);
    expect(items.some((item) => item.includes("واتساب"))).toBe(true);
    expect(items).not.toContain(defaultCardText("clinic", plan(SMALL_ORG_PLAN), "ar")[0]);
    // The language left unwritten, and other activities, keep the built-in text.
    expect(activityPlanItems("clinic", plan(SMALL_ORG_PLAN), "en", display)).toEqual(activityPlanItems("clinic", plan(SMALL_ORG_PLAN), "en"));
    expect(activityPlanItems("realestate", plan(SMALL_ORG_PLAN), "ar", display)).toEqual(activityPlanItems("realestate", plan(SMALL_ORG_PLAN), "ar"));
  });

  it("highlights the chosen plan, or none", () => {
    expect(isFeaturedPlan(SMALL_ORG_PLAN, EMPTY_DISPLAY)).toBe(true);
    expect(isFeaturedPlan(REGULAR_PLAN, change({ featured: REGULAR_PLAN }))).toBe(true);
    expect(isFeaturedPlan(SMALL_ORG_PLAN, change({ featured: REGULAR_PLAN }))).toBe(false);
    expect(PLAN_ORDER.some((name) => isFeaturedPlan(name, change({ featured: NO_FEATURED })))).toBe(false);
  });

  it("orders, renames and hides activities, never the fallback one", () => {
    const display = change({ order: ["cars", "clinic"], activities: { clinic: { ar: "المراكز الطبية", en: "", hidden: false }, food: { ar: "", en: "", hidden: true }, other: { ar: "", en: "", hidden: true } } });
    expect(visibleActivities(display)).toEqual(["cars", "clinic", "store", "realestate", "online", "other"]);
    expect(shownActivity("clinic", "ar", display)).toEqual({ label: "المراكز الطبية", title: "باقات المراكز الطبية" });
    expect(shownActivity("clinic", "en", display).label).toBe("Clinics");
    expect(activityComparisonRows("clinic", display)[0]).toMatchObject({ ar: "المراكز الطبية", heading: true });
  });

  it("shows the same names and bullets on a client's billing page", () => {
    const display = { ...renamed, featured: REGULAR_PLAN, items: { [itemsKey("clinic", REGULAR_PLAN)]: { ar: ["ميزة مكتوبة من الإدارة"], en: [] } } };
    const html = renderToStaticMarkup(createElement(BillingClient, { plans: [plan(REGULAR_PLAN)], currentPlan: "", lang: "ar", isTestMode: false, activity: "clinic", display }));
    expect(html).toContain("<h2>الانطلاقة</h2>");
    expect(html).toContain("ميزة مكتوبة من الإدارة");
    expect(html).toContain("plan-card featured");
  });
});

describe("saving how packages are shown", () => {
  const regular = plan(REGULAR_PLAN);
  const rows = () => BUSINESS_ACTIVITIES.map((activity) => ({ activity, ar: "", en: "", hidden: false }));

  it("keeps only what differs from the built-in text", async () => {
    const store = await import("../lib/pricing-display-store");
    expect(await store.getPricingDisplay()).toEqual(EMPTY_DISPLAY);

    await store.savePlanText(regular, { nameAr: "  الانطلاقة  ", nameEn: "Regular", audienceAr: "", audienceEn: "" });
    expect((await store.getPricingDisplay()).plans[REGULAR_PLAN]).toEqual({ nameAr: "الانطلاقة", nameEn: "", audienceAr: "", audienceEn: "" });
    await store.savePlanText(regular, { nameAr: "العادية" });
    expect((await store.getPricingDisplay()).plans).toEqual({});

    const original = { ar: defaultCardText("clinic", regular, "ar").join("\n"), en: defaultCardText("clinic", regular, "en").join("\n") };
    await store.saveCardText("clinic", regular, original);
    expect((await store.getPricingDisplay()).items).toEqual({});
    await store.saveCardText("clinic", regular, { ar: "أولى\n\n  ثانية ", en: original.en });
    expect((await store.getPricingDisplay()).items).toEqual({ [itemsKey("clinic", REGULAR_PLAN)]: { ar: ["أولى", "ثانية"], en: [] } });
    await store.saveCardText("clinic", regular, { ar: "", en: "" });
    expect((await store.getPricingDisplay()).items).toEqual({});
  });

  it("saves the activities and the highlighted plan, and goes back to the built-in ones", async () => {
    const store = await import("../lib/pricing-display-store");
    const list = rows().reverse().map((item) => (item.activity === "food" ? { ...item, hidden: true } : item));
    expect(await store.saveActivities(list)).toEqual({ ok: true });
    expect(visibleActivities(await store.getPricingDisplay())).toEqual(["other", "online", "cars", "realestate", "clinic", "store"]);
    await store.saveActivities(rows());
    expect(await store.getPricingDisplay()).toEqual(EMPTY_DISPLAY);

    await store.saveFeatured(REGULAR_PLAN, [regular]);
    expect((await store.getPricingDisplay()).featured).toBe(REGULAR_PLAN);
    await store.saveFeatured("", [regular]);
    expect((await store.getPricingDisplay()).featured).toBe("");
  });

  it("refuses what would break the page", async () => {
    const store = await import("../lib/pricing-display-store");
    expect((await store.saveActivities(rows().slice(1))).ok).toBe(false);
    expect((await store.saveActivities(rows().map((item) => (item.activity === "other" ? { ...item, hidden: true } : item)))).ok).toBe(false);
    expect((await store.saveCardText("nothing", regular, { ar: "x" })).ok).toBe(false);
    expect((await store.saveFeatured("باقة غير موجودة", [regular])).ok).toBe(false);
    expect(await store.getPricingDisplay()).toEqual(EMPTY_DISPLAY);
  });
});
