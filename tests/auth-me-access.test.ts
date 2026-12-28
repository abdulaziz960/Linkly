import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { INDIVIDUALS_PLAN, lockedViewsForPlan } from "../lib/plan-access";
import type { ViewKey } from "../app/dashboard/types";

const testDbPath = join(process.cwd(), "tests", ".tmp-auth-me-access.db");
type TestUser = { id: string; email: string; tenantId: string; role: string };
let user: TestUser | null = null;
vi.mock("../lib/auth", () => ({ getCurrentUser: async () => user }));

const person = (role: string, tenantId: string, email = "a@x.test"): TestUser => ({ id: "u-1", email, tenantId, role });
const me = async () => (await import("../app/api/auth/me/route")).GET();
const views = async () => ((await (await me()).json()) as { access: { views: ViewKey[] } }).access.views;

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  await (await import("../lib/database")).ensureSchema();
  const { prisma } = await import("../lib/prisma");
  await prisma.employee.create({ data: { id: "e-1", tenantId: "t-open", name: "سارة", email: "a@x.test", role: "موظف دعم", status: "متصل", permissions: "المحادثات + الوسوم", initial: "س" } });
  await prisma.subscription.create({ data: { id: "s-1", tenantId: "t-small", companyName: "x", ownerName: "x", ownerEmail: "o@x.test", plan: INDIVIDUALS_PLAN, status: "نشط", renewalAt: "2030-01-01", createdAt: "2026-01-01", updatedAt: "2026-01-01" } });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

describe("the sections the mobile app may show", () => {
  it("gives an employee only what their permissions open", async () => {
    user = person("موظف دعم", "t-open");
    expect((await views()).sort()).toEqual(["inbox", "tags"]);
  });

  it("does not use a permission written in another workspace", async () => {
    user = person("موظف دعم", "t-other");
    expect(await views()).toEqual(["inbox"]);
  });

  it("caps the owner by the package", async () => {
    user = person("مالك الحساب", "t-open");
    expect(await views()).toContain("campaigns");
    user = person("مالك الحساب", "t-small");
    const locked = lockedViewsForPlan(INDIVIDUALS_PLAN);
    expect(locked.length).toBeGreaterThan(0);
    expect((await views()).filter((view) => locked.includes(view))).toEqual([]);
  });

  it("says which channels, ad platforms and stores the package has", async () => {
    const access = async () => ((await (await me()).json()) as { access: Record<string, unknown> }).access;
    user = person("مالك الحساب", "t-small");
    const { buildPlanAccess } = await import("../lib/plan-access");
    const small = buildPlanAccess(INDIVIDUALS_PLAN, null);
    expect(await access()).toMatchObject({ adPlatforms: small.adPlatforms, stores: small.stores, previewChannels: [] });
    user = person("مالك الحساب", "t-open");
    expect((await access()).channels).toBe("*");
  });

  it("answers 401 without a session", async () => {
    user = null;
    expect((await me()).status).toBe(401);
  });
});
