import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clientGroupLabel, matchesClientGroup } from "../lib/client-groups";
import { clientsToCsv } from "../app/linkly-admin007/clients/clients-filters";
import type { SubscriptionRow } from "../app/linkly-admin007/types";

const testDbPath = join(process.cwd(), "tests", ".tmp-admin-client-groups.db");

const requirePlatformAdmin = vi.fn();
const getSubscriptions = vi.fn();
const recordAdminAction = vi.fn();
vi.mock("../lib/admin-auth", () => ({ requirePlatformAdmin: (...a: unknown[]) => requirePlatformAdmin(...a) }));
vi.mock("../lib/subscriptions", () => ({ getSubscriptions: (...a: unknown[]) => getSubscriptions(...a) }));
vi.mock("../lib/admin-audit", () => ({ recordAdminAction: (...a: unknown[]) => recordAdminAction(...a) }));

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

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost/api/admin/clients/groups", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("client groups", () => {
  it("filters by group, including the unclassified", () => {
    expect(matchesClientGroup("audience", "all")).toBe(true);
    expect(matchesClientGroup("audience", "audience")).toBe(true);
    expect(matchesClientGroup("audience", "private")).toBe(false);
    expect(matchesClientGroup(undefined, "none")).toBe(true);
    expect(matchesClientGroup("private", "none")).toBe(false);
    expect(clientGroupLabel("private")).toBe("خاص");
    expect(clientGroupLabel(undefined)).toBe("غير مصنف");
  });

  it("adds the group to the exported file", () => {
    const row = { tenantId: "t-1", companyName: "شركة", ownerName: "م", ownerEmail: "a@b.co", status: "نشط", plan: "p", billingCycle: "شهري", amount: 1, employeeCount: 1, employeeLimit: 1, conversationCount: 0, renewalAt: "", createdAt: "" } as unknown as SubscriptionRow;
    const [header, line] = clientsToCsv([row], { "t-1": "audience" }).split("\r\n");
    expect(header.endsWith(",التصنيف")).toBe(true);
    expect(line.endsWith(",أودينس")).toBe(true);
  });

  it("stores, changes and removes a client's group", async () => {
    const { getClientGroups, setClientGroup } = await import("../lib/admin-client-groups");
    expect(await getClientGroups()).toEqual({});
    await setClientGroup(["t-a", "t-b", "t-a"], "audience", "admin");
    await setClientGroup(["t-b"], "private", "admin");
    expect(await getClientGroups()).toEqual({ "t-a": "audience", "t-b": "private" });
    await setClientGroup(["t-a"], null, "admin");
    expect(await getClientGroups()).toEqual({ "t-b": "private" });
  });
});

describe("POST /api/admin/clients/groups", () => {
  beforeEach(() => {
    requirePlatformAdmin.mockReset().mockResolvedValue({ id: "a1", name: "Admin" });
    getSubscriptions.mockReset().mockResolvedValue([{ tenantId: "t-real" }]);
    recordAdminAction.mockReset();
  });

  it("refuses a wrong Origin and a caller without the clients permission", async () => {
    const { POST } = await import("../app/api/admin/clients/groups/route");
    expect((await POST(post({ tenantIds: ["t-real"], group: "private" }, { Origin: "https://evil.example.com" }))).status).toBe(403);
    requirePlatformAdmin.mockResolvedValue(null);
    expect((await POST(post({ tenantIds: ["t-real"], group: "private" }))).status).toBe(403);
    expect(requirePlatformAdmin).toHaveBeenCalledWith("clients");
  });

  it("accepts only the two groups (or removal) for real clients", async () => {
    const { POST } = await import("../app/api/admin/clients/groups/route");
    const { getClientGroups } = await import("../lib/admin-client-groups");
    expect((await POST(post({ tenantIds: ["t-real"], group: "vip" }))).status).toBe(400);
    expect((await POST(post({ tenantIds: ["t-real"] }))).status).toBe(400);
    expect((await POST(post({ tenantIds: ["t-ghost"], group: "private" }))).status).toBe(404);
    expect((await POST(post({ tenantIds: ["t-real", "t-ghost"], group: "audience" }))).status).toBe(200);
    expect(await getClientGroups()).toMatchObject({ "t-real": "audience" });
    expect((await getClientGroups())["t-ghost"]).toBeUndefined();
    expect((await POST(post({ tenantIds: ["t-real"], group: null }))).status).toBe(200);
    expect((await getClientGroups())["t-real"]).toBeUndefined();
    expect(recordAdminAction).toHaveBeenCalledWith(expect.anything(), "set-client-group", expect.anything(), expect.stringContaining("أودينس"));
  });
});
