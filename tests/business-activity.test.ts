import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ACTIVITY_START_PLAN, BUSINESS_ACTIVITIES, activityOfBusinessType, activityUpgradeTarget, applyActivity, isPlanOpenForActivity, signupTypeForActivity } from "../lib/business-activity";
import { INDIVIDUALS_PLAN as P199, LARGE_ORG_PLAN as P899, NO_GRANTS, PLAN_ORDER, REGULAR_PLAN as P349, SMALL_ORG_PLAN as P599, buildPlanAccess, isStoreIntegrationAllowed, parseGrantKeys, planLimit } from "../lib/plan-access";
import { activityComparisonRows, activityPlanItems } from "../lib/activity-pricing";

const testDbPath = join(process.cwd(), "tests", ".tmp-business-activity.db");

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

const access = (plan: string, activity: Parameters<typeof applyActivity>[1], manual = NO_GRANTS) => buildPlanAccess(plan, "*", false, applyActivity(manual, activity, plan));
const limit = (plan: string, activity: Parameters<typeof applyActivity>[1], kind: Parameters<typeof planLimit>[1]) => planLimit(plan, kind, applyActivity(NO_GRANTS, activity, plan));

describe("a workspace with no activity", () => {
  it("keeps exactly what its plan gives", () => {
    for (const plan of PLAN_ORDER) {
      expect(applyActivity(NO_GRANTS, null, plan)).toBe(NO_GRANTS);
      expect(planLimit(plan, "doctors")).toBeNull();
      expect(planLimit(plan, "projects")).toBeNull();
      expect(isPlanOpenForActivity(plan, null)).toBe(true);
    }
    expect(buildPlanAccess(P349, "*")).toMatchObject({ stores: ["salla"], adIntegrations: true, adPlatforms: ["meta"], blockedExtras: [] });
    expect(buildPlanAccess(P899, "*")).toMatchObject({ stores: ["salla", "zid", "shopify"], adIntegrations: true });
    // Meta comes from 349 for everyone; the ad links are in every package.
    expect(buildPlanAccess(P599, "*")).toMatchObject({ stores: ["salla"], adIntegrations: true, adPlatforms: ["meta"] });
    expect(buildPlanAccess(P199, "*")).toMatchObject({ adPlatforms: [] });
    expect(buildPlanAccess(P349, "*").hiddenViews).toEqual(["pipeline"]);
    for (const plan of PLAN_ORDER) expect(buildPlanAccess(plan, "*").lockedViews).not.toContain("adLinks");
  });
});

describe("where each business's packages start", () => {
  it("is 199 for stores and others, and 349 for the rest", () => {
    expect(BUSINESS_ACTIVITIES.filter((activity) => ACTIVITY_START_PLAN[activity] === P199)).toEqual(["store", "other"]);
    expect(isPlanOpenForActivity(P199, "clinic")).toBe(false);
    expect(isPlanOpenForActivity(P349, "clinic")).toBe(true);
    expect(isPlanOpenForActivity("باقة خاصة", "clinic")).toBe(true);
  });

  it("maps the signup business types", () => {
    expect(activityOfBusinessType("retail")).toBe("food");
    expect(activityOfBusinessType("healthcare")).toBe("clinic");
    expect(activityOfBusinessType("online_seller")).toBe("online");
    expect(activityOfBusinessType("beauty")).toBe("other");
    expect(activityOfBusinessType("toString")).toBeNull();
    expect(activityOfBusinessType(undefined)).toBeNull();
    expect(signupTypeForActivity("clinic")).toBe("healthcare");
    expect(signupTypeForActivity("food")).toBe("");
  });
});

describe("what a package includes for a business", () => {
  it("sells the catalog to restaurants from 349, without loyalty and daily closing until 599", () => {
    expect(access(P349, "food").lockedViews).not.toContain("catalog");
    expect(access(P349, "food").blockedExtras).toEqual(["loyalty", "dailyClosing", "leadStats", "whatsappApiNumber"]);
    expect(access(P599, "food").blockedExtras).toEqual([]);
    expect([P349, P599, P899].map((plan) => limit(plan, "food", "products"))).toEqual([100, 200, 300]);
    expect([P349, P599, P899].map((plan) => limit(plan, "food", "branches"))).toEqual([30, 65, 100]);
    expect(access(P199, "food").lockedViews).toContain("catalog");
    expect(access(P349, "food").hiddenViews).toContain("pipeline");
    for (const activity of ["food", "online"] as const) {
      expect(access(P349, activity)).toMatchObject({ adPlatforms: ["meta"], stores: [] });
      expect(access(P349, activity).hiddenViews).not.toContain("integrations");
      expect(access(P899, activity).adPlatforms).toEqual(["meta", "snapchat", "tiktok"]);
    }
    expect(access(P349, "online").hiddenViews).toContain("branches");
  });

  it("opens Zid to online stores from 199, and Shopify only where the plan has it", () => {
    expect(access(P199, "store").stores).toEqual(["salla", "zid"]);
    expect(access(P899, "store").stores).toEqual(["salla", "zid", "shopify"]);
    expect(isStoreIntegrationAllowed(P199, applyActivity(NO_GRANTS, "store", P199), "zid")).toBe(true);
    expect(isStoreIntegrationAllowed(P199, applyActivity(NO_GRANTS, "store", P199), "shopify")).toBe(false);
    expect(access(P199, "store").hiddenViews).toEqual(expect.arrayContaining(["catalog", "branches"]));
    expect(access(P199, "store").hiddenViews).not.toContain("integrations");
  });

  it("caps clinics by doctors and branches, and real estate by projects", () => {
    expect([P349, P599, P899].map((plan) => limit(plan, "clinic", "doctors"))).toEqual([3, 10, null]);
    expect([P349, P599, P899].map((plan) => limit(plan, "clinic", "clinicBranches"))).toEqual([1, 3, 50]);
    expect([P349, P599, P899].map((plan) => limit(plan, "realestate", "projects"))).toEqual([2, 10, null]);
    expect(access(P349, "clinic").hiddenViews).not.toContain("pipeline");
    expect(access(P349, "realestate").hiddenViews).not.toContain("pipeline");
    expect(activityUpgradeTarget("clinic", "doctors", 3)).toBe(P599);
    expect(activityUpgradeTarget("clinic", "doctors", 10)).toBe(P899);
    expect(activityUpgradeTarget("food", "products", 100)).toBe(P599);
  });

  it("shows ad platforms from Meta at 349, and the integrations page only when it has something", () => {
    expect(access(P199, "other").hiddenViews).toContain("integrations");
    expect(access(P349, "other")).toMatchObject({ adPlatforms: ["meta"] });
    expect(access(P349, "clinic")).toMatchObject({ adPlatforms: ["meta"], stores: [] });
    expect(access(P599, "clinic")).toMatchObject({ adPlatforms: ["meta"], stores: [] });
    expect(access(P599, "clinic").hiddenViews).not.toContain("integrations");
    expect(access(P899, "clinic").adPlatforms).toEqual(["meta", "snapchat", "tiktok"]);
    expect(access(P899, "clinic").hiddenViews).not.toContain("developers");
    expect(access(P899, "clinic").hiddenViews).toContain("branches");
    // Every business connects outside platforms and systems from the highest package only.
    for (const activity of BUSINESS_ACTIVITIES) {
      expect(access(P899, activity).hiddenViews).not.toContain("developers");
      expect(access(P899, activity).lockedViews).not.toContain("developers");
      for (const plan of [P349, P599]) expect(access(plan, activity).lockedViews, `${activity} ${plan}`).toContain("developers");
    }
  });

  it("lets what the platform team grants by hand win", () => {
    const manual = parseGrantKeys(["catalog", "limit:doctors=20"]);
    expect(planLimit(P349, "doctors", applyActivity(manual, "clinic", P349))).toBe(20);
    expect(access(P349, "clinic", manual).hiddenViews).not.toContain("catalog");
    expect(access(P349, "food", manual).blockedExtras).toEqual(["leadStats", "whatsappApiNumber"]);
  });
});

describe("the pricing texts match what is enforced", () => {
  const row = (activity: Parameters<typeof activityComparisonRows>[0], english: string) => activityComparisonRows(activity).find((item) => item.en === english);

  it("writes the same sizes the system enforces", () => {
    for (const [activity, english, kind] of [["food", "Products", "products"], ["clinic", "Doctors", "doctors"], ["clinic", "Clinic branches", "clinicBranches"], ["realestate", "Projects", "projects"]] as const) {
      const cells = row(activity, english)!.cells!;
      [P349, P599, P899].forEach((plan, index) => {
        const enforced = limit(plan, activity, kind);
        const cell = cells[index + 1] as { en: string };
        expect(cell.en, `${english} on ${plan}`).toContain(enforced === null ? "Unlimited" : String(enforced));
      });
    }
    for (const english of ["Loyalty program", "Daily closing and cashier shifts"]) expect(row("food", english)!.cells).toEqual([false, false, true, true, true]);
  });

  it("leaves out what a business does not see", () => {
    expect(row("food", "Salla integration: orders, abandoned carts and WhatsApp updates")).toBeUndefined();
    expect(row("store", "Salla integration: orders, abandoned carts and WhatsApp updates")).toBeDefined();
    expect(row("clinic", "Product catalog and buying on WhatsApp")).toBeUndefined();
    expect(row("realestate", "API and webhooks")!.cells).toEqual([false, false, false, true, true]);
    for (const activity of BUSINESS_ACTIVITIES) {
      expect(row(activity, "API and webhooks")!.cells).toEqual([false, false, false, true, true]);
      expect(activityPlanItems(activity, { name: P899, employeeLimit: 8, allowedChannels: "whatsapp", messageQuota: 1200 }, "ar").some((item) => item.includes("API"))).toBe(true);
    }
    expect(row("clinic", "API and webhooks")).toBeDefined();
  });

  it("lists a first card in full and later cards as additions", () => {
    const plan = (name: string) => ({ name, employeeLimit: 3, allowedChannels: "whatsapp", messageQuota: 300 });
    const first = activityPlanItems("clinic", plan(P349), "ar");
    expect(first).toContain("حتى 3 أطباء وفرع واحد");
    expect(first).toContain("صندوق محادثات موحد");
    expect(first.some((item) => item.startsWith("كل ما في"))).toBe(false);
    const second = activityPlanItems("clinic", plan(P599), "ar");
    expect(second[1]).toBe("كل ما في العادية، ومعه:");
    expect(second).toContain("حتى 10 أطباء و3 فروع");
  });
});

describe("the limits are enforced on the server", () => {
  async function tenant(tenantId: string, plan: string, activity: Parameters<typeof applyActivity>[1]) {
    const { ensureSchema } = await import("../lib/database");
    const { prisma } = await import("../lib/prisma");
    await ensureSchema();
    const now = new Date(Date.now() + 86_400_000).toISOString();
    await prisma.subscription.create({ data: { id: `sub-${tenantId}`, tenantId, companyName: tenantId, ownerName: "O", ownerEmail: `${tenantId}@x.sa`, plan, status: "نشط", renewalAt: now, createdAt: now, updatedAt: now } });
    const { setTenantActivity } = await import("../lib/tenant-activity");
    await setTenantActivity(tenantId, activity ?? null, "test");
  }

  it("stops the third project of a real-estate office on 349", async () => {
    await tenant("t-office", P349, "realestate");
    const { createProject } = await import("../lib/crm-projects");
    const { planLimitBlockedMessage } = await import("../lib/plan-access-server");
    for (const name of ["مشروع أول", "مشروع ثاني"]) {
      expect(await planLimitBlockedMessage("t-office", "projects")).toBeNull();
      expect((await createProject("t-office", { name })).ok).toBe(true);
    }
    expect(await planLimitBlockedMessage("t-office", "projects")).toContain(P599);
  });

  it("stops the fourth doctor and the second branch of a clinic on 349, and nobody without an activity", async () => {
    await tenant("t-clinic", P349, "clinic");
    await tenant("t-old", P349, null);
    const { saveClinicBranch, saveDoctor } = await import("../lib/clinic");
    const { planLimitBlockedMessage } = await import("../lib/plan-access-server");
    for (const id of ["t-clinic", "t-old"]) {
      expect((await saveClinicBranch(id, { name: "الفرع الرئيسي" })).ok).toBe(true);
      for (const name of ["أحمد", "سارة", "ليلى"]) expect((await saveDoctor(id, { name: `د. ${name}`, specialty: "أسنان", workDays: [0, 1], periods: [{ start: "09:00", end: "12:00" }], slotMinutes: 30 })).ok).toBe(true);
    }
    expect(await planLimitBlockedMessage("t-clinic", "doctors")).toContain("(3)");
    expect(await planLimitBlockedMessage("t-clinic", "clinicBranches")).toContain("(1)");
    expect(await planLimitBlockedMessage("t-old", "doctors")).toBeNull();
    expect(await planLimitBlockedMessage("t-old", "clinicBranches")).toBeNull();
  });

  it("records the activity at signup, and keeps loyalty off a restaurant on 349", async () => {
    const { createTenantWithSubscription } = await import("../lib/subscriptions");
    const { getTenantActivity, setTenantActivity } = await import("../lib/tenant-activity");
    const created = await createTenantWithSubscription({ companyName: "مطعم", businessType: "restaurant", ownerName: "م", ownerEmail: "rest@x.sa", plan: P349, status: "تجربة", amount: 0, billingCycle: "تجربة 3 أيام", renewalAt: new Date(Date.now() + 86_400_000).toISOString(), adminName: "test" });
    const tenantId = created.subscription!.tenantId;
    expect(await getTenantActivity(tenantId)).toBe("food");
    const { getLoyaltySettings, saveLoyaltySettings } = await import("../lib/loyalty");
    await saveLoyaltySettings(tenantId, { enabled: true, goal: 5, rewardKind: "percent", rewardValue: 10, validDays: 30 });
    expect((await getLoyaltySettings(tenantId)).enabled).toBe(false);
    await setTenantActivity(tenantId, null, "test");
    expect((await getLoyaltySettings(tenantId)).enabled).toBe(true);
  });

  it("refuses to move a clinic's trial below its first package", async () => {
    await tenant("t-trial", P349, "clinic");
    const { isPlanOpenForActivity: open } = await import("../lib/business-activity");
    const { getTenantActivity } = await import("../lib/tenant-activity");
    expect(open(P199, await getTenantActivity("t-trial"))).toBe(false);
  });
});

describe("what the dashboard offers", () => {
  it("offers only auto-reply steps the package and the business have", async () => {
    const { isBotStepOffered } = await import("../lib/plan-access");
    const individuals = buildPlanAccess(P199, "*");
    expect(isBotStepOffered(individuals, "إرسال رسالة")).toBe(true);
    expect(isBotStepOffered(individuals, "تحويل لفريق")).toBe(false);
    expect(isBotStepOffered(individuals, "عرض الكتالوج")).toBe(false);
    // 599 has every step type, but not the catalog section, so its steps are not offered either.
    expect(isBotStepOffered(buildPlanAccess(P599, "*"), "عرض الكتالوج")).toBe(false);
    expect(isBotStepOffered(access(P349, "food"), "عرض الكتالوج")).toBe(true);
    expect(isBotStepOffered(access(P899, "store"), "تتبع الطلب")).toBe(false);
    expect(isBotStepOffered(access(P899, "online"), "أقرب فرع")).toBe(false);
  });

  it("offers only employee permissions that open something", async () => {
    const { isPermissionOffered } = await import("../lib/permissions");
    const unavailable = (data: ReturnType<typeof access>) => [...data.lockedViews, ...data.hiddenViews];
    const restaurant = unavailable(access(P349, "food"));
    expect(isPermissionOffered(restaurant, "المنتجات")).toBe(true);
    expect(isPermissionOffered(restaurant, "المواعيد")).toBe(false);
    const clinic = unavailable(access(P349, "clinic"));
    expect(isPermissionOffered(clinic, "المواعيد")).toBe(true);
    expect(isPermissionOffered(clinic, "المنتجات")).toBe(false);
    const solo = unavailable(access(P199, "store"));
    expect(isPermissionOffered(solo, "الحملات")).toBe(false);
    expect(isPermissionOffered(solo, "الفرق")).toBe(false);
    expect(isPermissionOffered(solo, "المحادثات")).toBe(true);
    expect(isPermissionOffered(solo, "قنوات التواصل")).toBe(true);
  });

  it("lists Meta lead forms from 349 for every business", () => {
    for (const activity of BUSINESS_ACTIVITIES) {
      expect(activityComparisonRows(activity).some((item) => item.channel === "meta_leads"), activity).toBe(true);
      expect(activityComparisonRows(activity).find((item) => item.en.startsWith("Ad-platform integrations"))!.cells![0]).toBe(false);
      const items = activityPlanItems(activity, { name: P349, employeeLimit: 3, allowedChannels: "whatsapp,instagram,telegram,email,meta_leads", messageQuota: 300 }, "ar");
      expect(items.some((item) => item.startsWith("إعلانات ميتا")), activity).toBe(true);
    }
  });

  it("switches the appointments on when the team makes a client a clinic", async () => {
    const { ensureSchema } = await import("../lib/database");
    const { prisma } = await import("../lib/prisma");
    await ensureSchema();
    const now = new Date(Date.now() + 86_400_000).toISOString();
    await prisma.subscription.create({ data: { id: "sub-t-turn", tenantId: "t-turn", companyName: "t-turn", ownerName: "O", ownerEmail: "turn@x.sa", plan: P349, status: "نشط", renewalAt: now, createdAt: now, updatedAt: now } });
    vi.doMock("../lib/admin-auth", () => ({ requirePlatformAdmin: async () => ({ id: "a", name: "Admin" }) }));
    vi.doMock("../lib/admin-audit", () => ({ recordAdminAction: async () => undefined }));
    const { POST } = await import("../app/api/admin/clients/activity/route");
    const { NextRequest } = await import("next/server");
    const set = (activity: string | null) => POST(new NextRequest("http://localhost/api/admin/clients/activity", { method: "POST", body: JSON.stringify({ tenantId: "t-turn", activity }) }));
    const { getClinicSettings } = await import("../lib/clinic");
    expect((await set("clinic")).status).toBe(200);
    expect((await getClinicSettings("t-turn")).enabled).toBe(true);
    expect((await set("food")).status).toBe(200);
    expect((await getClinicSettings("t-turn")).enabled).toBe(false);
  });
});

describe("a client the platform team adds", () => {
  it("gets the chosen activity, with its dashboard and limits", async () => {
    vi.doMock("../lib/admin-auth", () => ({ requirePlatformAdmin: async () => ({ id: "a", name: "Admin" }) }));
    vi.doMock("../lib/admin-audit", () => ({ recordAdminAction: async () => undefined }));
    const { POST } = await import("../app/api/admin/clients/route");
    const { NextRequest } = await import("next/server");
    const response = await POST(new NextRequest("http://localhost/api/admin/clients", { method: "POST", body: JSON.stringify({ company: "عيادة", owner: "مالك", ownerEmail: "added-clinic@x.sa", plan: P349, status: "نشط", amount: 349, billingCycle: "شهري", renewal: "2027-12-01", activity: "clinic" }) }));
    expect(response.status).toBe(200);
    const tenantId = ((await response.json()) as { data: { subscription: { tenantId: string } } }).data.subscription.tenantId;
    const { getTenantActivity } = await import("../lib/tenant-activity");
    const { getClinicSettings } = await import("../lib/clinic");
    const { getPlanAccessForTenant } = await import("../lib/plan-access-server");
    expect(await getTenantActivity(tenantId)).toBe("clinic");
    expect((await getClinicSettings(tenantId)).enabled).toBe(true);
    const data = await getPlanAccessForTenant(tenantId);
    expect(data.hiddenViews).toContain("catalog");
    expect(data.hiddenViews).not.toContain("pipeline");
  });
});

describe("ad links", () => {
  it("are in the first package of every business, and listed on its card", () => {
    for (const activity of BUSINESS_ACTIVITIES) {
      const start = ACTIVITY_START_PLAN[activity];
      const card = activityPlanItems(activity, { name: start, employeeLimit: 3, allowedChannels: "whatsapp", messageQuota: 300 }, "ar");
      expect(card.some((item) => item.startsWith("روابط الإعلانات")), activity).toBe(true);
      expect(access(start, activity).lockedViews).not.toContain("adLinks");
      expect(activityComparisonRows(activity).find((item) => item.en.startsWith("WhatsApp ad links"))!.cells).toEqual([true, true, true, true, true]);
    }
  });

  it("have a page of their own only where there is no leads page", () => {
    expect(access(P199, "store").hiddenViews).not.toContain("adLinks");
    expect(access(P349, "food").hiddenViews).not.toContain("adLinks");
    expect(access(P349, "clinic").hiddenViews).toContain("adLinks");
    expect(access(P349, "clinic").hiddenViews).not.toContain("pipeline");
  });

  it("can be opened by a campaigns employee of a business without the leads page", async () => {
    const { ensureSchema } = await import("../lib/database");
    const { prisma } = await import("../lib/prisma");
    await ensureSchema();
    const now = new Date(Date.now() + 86_400_000).toISOString();
    await prisma.subscription.create({ data: { id: "sub-t-links", tenantId: "t-links", companyName: "t-links", ownerName: "O", ownerEmail: "links@x.sa", plan: P199, status: "نشط", renewalAt: now, createdAt: now, updatedAt: now } });
    await prisma.employee.create({ data: { id: "emp-t-links", name: "مسوق", email: "marketer@x.sa", role: "موظف دعم", status: "متصل", permissions: "حملات", initial: "م", tenantId: "t-links" } });
    const { mayUseAdLinks } = await import("../lib/permissions-server");
    expect(await mayUseAdLinks({ email: "links@x.sa", tenantId: "t-links", role: "مالك الحساب" })).toBe(true);
    expect(await mayUseAdLinks({ email: "marketer@x.sa", tenantId: "t-links", role: "موظف دعم" })).toBe(true);
    expect(await mayUseAdLinks({ email: "nobody@x.sa", tenantId: "t-links", role: "موظف دعم" })).toBe(false);
  });
});
