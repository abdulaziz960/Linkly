import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-linkedin-pages.db");
const tenantId = "tenant-li-pages";
const owner = { id: "user-lip", name: "المالك", email: "owner@example.com", role: "مالك الحساب", tenantId };

vi.mock("../lib/auth", () => ({ authCookieName: "audiencew_session", getCurrentUser: async () => owner }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/push-notifications", async (original) => ({ ...(await original<object>()), notifyTenant: vi.fn().mockResolvedValue(undefined) }));

const names: Record<string, string> = { "11": "Rafad", "22": "Linkly" };
let managed: string[] = [];
let asked: string[] = [];

function linkedin(input: string | URL) {
  const url = String(input);
  asked.push(url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (url.includes("/oauth/v2/accessToken")) return json({ access_token: "tok", expires_in: 5_000_000 });
  if (url.includes("/organizationAcls")) return json({ elements: managed.map((id) => ({ organization: `urn:li:organization:${id}` })) });
  const org = url.match(/\/organizations\/(\d+)/);
  if (org) return names[org[1]] ? json({ localizedName: names[org[1]] }) : json({ message: "no" }, 403);
  if (url.includes("/rest/posts")) return json({ elements: [{ id: "urn:li:share:1" }] });
  if (url.includes("/comments")) return json({ elements: [{ commentUrn: "urn:li:comment:9", actor: "urn:li:person:z", message: { text: "hi" }, created: { time: Date.now() - 60_000 } }, { commentUrn: "urn:li:comment:10", actor: "urn:li:organization:22", message: { text: "from the page" }, created: { time: Date.now() - 50_000 } }] });
  throw new Error(`unexpected ${url}`);
}

async function row() {
  const { getIntegrationSettings } = await import("../lib/database");
  return getIntegrationSettings("linkedin", tenantId);
}
async function set(data: Record<string, string>) {
  const { prisma } = await import("../lib/prisma");
  await prisma.integrationSetting.updateMany({ where: { id: (await row()).id }, data });
}
async function callback() {
  const { GET } = await import("../app/api/linkedin/callback/route");
  const response = await GET(new NextRequest("http://localhost/api/linkedin/callback?code=c&state=s", { headers: { cookie: "audiencew_linkedin_state=s" } }));
  return new URL(response.headers.get("location")!).searchParams.get("linkedin");
}
async function choose(pageId: unknown) {
  const { POST } = await import("../app/api/linkedin/pages/route");
  return POST(new NextRequest("http://localhost/api/linkedin/pages", { method: "POST", body: JSON.stringify({ pageId }) }));
}
async function storeComment() {
  const { storeLinkedinComment } = await import("../lib/linkedin-inbox");
  await storeLinkedinComment({ tenantId, comment: { commentId: "urn:li:comment:1", actorUrn: "urn:li:person:a", actorName: "", text: "old page", createdAt: new Date().toISOString(), postUrn: "urn:li:share:1" } });
}
async function conversations() {
  const { prisma } = await import("../lib/prisma");
  return prisma.conversation.count({ where: { tenantId, channel: "linkedin" } });
}

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", "test-only-encryption-key-32-characters");
  vi.stubEnv("LINKEDIN_CLIENT_ID", "id");
  vi.stubEnv("LINKEDIN_CLIENT_SECRET", "secret");
  vi.stubEnv("CRON_SECRET", "cron-secret-for-tests");
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => linkedin(input)));
  await (await import("../lib/database")).ensureSchema();
});

beforeEach(async () => {
  asked = [];
  managed = ["11", "22"];
  await (await import("../lib/linkedin-data")).deleteLinkedinData(tenantId);
  await set({ status: "pending", accessToken: "", linkedinOrgId: "", linkedinOrgName: "", linkedinCommentsSyncedAt: "" });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await (await import("../lib/prisma")).prisma.$disconnect();
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
});

describe("choosing the LinkedIn Page", () => {
  it("connects the only Page by itself", async () => {
    managed = ["22"];
    expect(await callback()).toBe("connected");
    expect(await row()).toMatchObject({ status: "connected", linkedinOrgId: "22", linkedinOrgName: "Linkly" });
  });

  it("with several Pages connects none until one is chosen", async () => {
    expect(await callback()).toBe("pending");
    expect(await row()).toMatchObject({ status: "pending", linkedinOrgId: "" });
    const { GET } = await import("../app/api/linkedin/pages/route");
    expect((await (await GET()).json()).data).toEqual({ pages: [{ id: "11", name: "Rafad" }, { id: "22", name: "Linkly" }], selectedId: "" });
    expect((await choose("22")).status).toBe(200);
    expect(await row()).toMatchObject({ status: "connected", linkedinOrgId: "22", linkedinOrgName: "Linkly" });
  });

  it("keeps the chosen Page when LinkedIn is reconnected", async () => {
    await callback();
    await choose("22");
    await storeComment();
    expect(await callback()).toBe("connected");
    expect(await row()).toMatchObject({ linkedinOrgId: "22" });
    expect(await conversations()).toBe(1);
  });

  it("deletes the previous Page's comments when the Page changes, and only then", async () => {
    await callback();
    await choose("11");
    await storeComment();
    await choose("11");
    expect(await conversations()).toBe(1);
    await choose("22");
    expect(await conversations()).toBe(0);
  });

  it("refuses a Page the member does not administer", async () => {
    await callback();
    for (const id of ["33", "", null]) expect((await choose(id)).status).toBe(400);
    expect(await row()).toMatchObject({ status: "pending", linkedinOrgId: "" });
  });

  it("lists nothing, without calling LinkedIn, before the sign-in", async () => {
    const { GET } = await import("../app/api/linkedin/pages/route");
    expect((await (await GET()).json()).data).toEqual({ pages: [], selectedId: "" });
    expect(asked).toEqual([]);
  });

  it("a Page whose name cannot be read can still be chosen", async () => {
    managed = ["11", "44"];
    await callback();
    expect((await (await choose("44")).json()).data).toEqual({ id: "44", name: "LinkedIn 44" });
  });

  it("the comment job reads the chosen Page, not the first one", async () => {
    await callback();
    await choose("22");
    asked = [];
    const { GET } = await import("../app/api/cron/linkedin-comments/route");
    const response = await GET(new NextRequest("http://localhost/api/cron/linkedin-comments", { headers: { authorization: "Bearer cron-secret-for-tests" } }));
    expect(await response.json()).toMatchObject({ ok: true, synced: 1 });
    expect(new URL(asked.find((url) => url.includes("/rest/posts"))!).searchParams.get("author")).toBe("urn:li:organization:22");
  });
});
