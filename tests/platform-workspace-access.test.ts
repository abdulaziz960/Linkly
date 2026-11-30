import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { canAccessPath, isRemovedPlatformMember, mayOpenLinklyWorkspace } from "../lib/admin-permissions";

// Every platform team member's account lives inside Linkly's own workspace ("tenant-demo"). Only the support and
// full-manager roles may enter it, and a member removed from the team loses it altogether.

const testDbPath = join(process.cwd(), "tests", ".tmp-platform-workspace-access.db");
const session = vi.hoisted(() => ({ token: "" }));
const sendNotification = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (session.token ? { value: session.token } : undefined) }) }));
vi.mock("web-push", () => ({ default: { setVapidDetails: vi.fn(), sendNotification } }));

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("VAPID_PUBLIC_KEY", "test-public-key");
  vi.stubEnv("VAPID_PRIVATE_KEY", "test-private-key");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
  await seed("ws-manager");
  await seed("user-platform-writer");
  await seed("ws-support");
  await seed("ws-accountant");
  const { setAdminPermissions } = await import("../lib/admin-auth");
  await setAdminPermissions("user-platform-writer", ["content"], "ws-manager");
  await setAdminPermissions("ws-support", ["clients", "support"], "ws-manager");
  await setAdminPermissions("ws-accountant", ["clients", "billing"], "ws-manager");
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

async function seed(id: string) {
  const { prisma } = await import("../lib/prisma");
  await prisma.userAccount.create({
    data: { id, name: id, email: `${id}@team.test`, passwordHash: "", role: "مالك الحساب", tenantId: "tenant-demo", isPlatformAdmin: 1, createdAt: "اليوم" }
  });
}

async function viewerOf(id: string) {
  const { createSessionToken, getCurrentUser } = await import("../lib/auth");
  const { prisma } = await import("../lib/prisma");
  const { invalidateUserCache } = await import("../lib/tenant-subscription-row");
  invalidateUserCache();
  const account = await prisma.userAccount.findUnique({ where: { id } });
  session.token = createSessionToken(id, 3600, account?.sessionVersion ?? 0);
  return getCurrentUser();
}

describe("who may open Linkly's workspace", () => {
  it("is the support and team permissions only", () => {
    expect(mayOpenLinklyWorkspace(["support"])).toBe(true);
    expect(mayOpenLinklyWorkspace(["team"])).toBe(true);
    expect(mayOpenLinklyWorkspace(["content"])).toBe(false);
    expect(mayOpenLinklyWorkspace(["clients", "billing", "tech"])).toBe(false);
    // The sidebar link carries a query string.
    expect(canAccessPath(["content"], "/dashboard?view=inbox")).toBe(false);
    expect(canAccessPath(["support"], "/dashboard?view=inbox")).toBe(true);
    // The quotes pages already require billing; their sidebar link follows.
    expect(canAccessPath(["content"], "/linkly-admin007/quotes")).toBe(false);
    expect(canAccessPath(["billing"], "/linkly-admin007/quotes")).toBe(true);
  });

  it("keeps the manager and support in it", async () => {
    for (const id of ["ws-manager", "ws-support"]) {
      const user = await viewerOf(id);
      expect(user).toMatchObject({ tenantId: "tenant-demo", role: "مالك الحساب", workspaceRestricted: false });
    }
  });

  it("gives a writer or an accountant an empty workspace they do not own, while the admin panel still works", async () => {
    for (const id of ["user-platform-writer", "ws-accountant"]) {
      const user = await viewerOf(id);
      expect(user).toMatchObject({ tenantId: `platform-no-workspace:${id}`, role: "موظف دعم", homeTenantId: "tenant-demo", workspaceRestricted: true, isPlatformAdmin: 1 });
    }
    const { requirePlatformAdmin } = await import("../lib/admin-auth");
    await viewerOf("user-platform-writer");
    expect(await requirePlatformAdmin("content")).not.toBeNull();
    expect(await requirePlatformAdmin("clients")).toBeNull();
  });

  it("does not show the company's conversations to a restricted member, even by calling the address", async () => {
    const { prisma } = await import("../lib/prisma");
    await prisma.customer.create({ data: { id: "linkly-private-customer", name: "عميل لنكلي", phone: "966500000001", initial: "ع", tenantId: "tenant-demo" } });
    await prisma.conversation.create({ data: { id: "linkly-private", customerId: "linkly-private-customer", lastMessage: "مرحبا", status: "مفتوحة", assignee: "", tenantId: "tenant-demo" } });
    const { GET } = await import("../app/api/conversations/route");
    const { NextRequest } = await import("next/server");
    const read = async () => JSON.stringify(await (await GET(new NextRequest("http://localhost/api/conversations"))).json());

    await viewerOf("ws-manager");
    expect(await read()).toContain("linkly-private");
    await viewerOf("user-platform-writer");
    expect(await read()).not.toContain("linkly-private");
  });

  it("stops message notifications to a restricted member's old device", async () => {
    const { saveSubscription, notifyTenant } = await import("../lib/push-notifications");
    await saveSubscription("ws-manager", "tenant-demo", { endpoint: "https://push.example/manager", keys: { p256dh: "p", auth: "a" } });
    await saveSubscription("user-platform-writer", "tenant-demo", { endpoint: "https://push.example/writer", keys: { p256dh: "p", auth: "a" } });
    sendNotification.mockReset().mockResolvedValue(undefined);
    await notifyTenant("tenant-demo", { title: "عميل", body: "رسالة", url: "/dashboard?view=inbox" });
    expect(sendNotification.mock.calls.map((call) => call[0].endpoint)).toEqual(["https://push.example/manager"]);
  });
});

describe("removing a team member", () => {
  it("signs them out, closes the account and removes their devices", async () => {
    const { prisma } = await import("../lib/prisma");
    const { revokePlatformAdmin } = await import("../lib/platform-team");
    const { createSessionToken, getCurrentUser } = await import("../lib/auth");
    await viewerOf("ws-support");
    // Even if they had locked themselves out earlier, removal must not be undone by a password reset.
    await prisma.userAccount.update({ where: { id: "ws-support" }, data: { lockedAt: new Date().toISOString() } });
    const oldToken = session.token;

    await revokePlatformAdmin("ws-support", "ws-manager");

    expect(await prisma.userAccount.findUnique({ where: { id: "ws-support" } })).toMatchObject({ isPlatformAdmin: 0, disabled: 1, lockedAt: "", sessionVersion: 1 });
    expect(await prisma.pushSubscription.count({ where: { userId: "ws-support" } })).toBe(0);
    session.token = oldToken;
    expect(await getCurrentUser()).toBeNull();
    session.token = createSessionToken("ws-support", 3600, 1);
    expect(await getCurrentUser()).toBeNull();
  });

  it("also shuts out a member removed before this fix", async () => {
    const { prisma } = await import("../lib/prisma");
    await prisma.userAccount.create({
      data: { id: "user-platform-gone", name: "gone", email: "gone@team.test", passwordHash: "", role: "مالك الحساب", tenantId: "tenant-demo", isPlatformAdmin: 0, createdAt: "اليوم" }
    });
    expect(await viewerOf("user-platform-gone")).toBeNull();
  });

  it("does not match someone who was later added to a workspace as an employee", () => {
    const base = { id: "user-platform-abc", tenantId: "tenant-demo", role: "مالك الحساب", isPlatformAdmin: 0 };
    expect(isRemovedPlatformMember(base)).toBe(true);
    expect(isRemovedPlatformMember({ ...base, role: "موظف دعم" })).toBe(false);
    expect(isRemovedPlatformMember({ ...base, tenantId: "tenant-other" })).toBe(false);
    expect(isRemovedPlatformMember({ ...base, isPlatformAdmin: 1 })).toBe(false);
    expect(isRemovedPlatformMember({ ...base, id: "user-123" })).toBe(false);
  });
});
