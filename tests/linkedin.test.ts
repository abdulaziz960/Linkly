import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/prisma", () => ({ prisma: {} }));
vi.mock("../lib/secret-storage", () => ({ decryptSecret: (value: string) => value, encryptSecret: (value: string) => value }));

import { linkedinScope, linkedinVersion, listPostComments, postCommentReply } from "../lib/linkedin";
import type { IntegrationSettings } from "../app/dashboard/types";

const settings = {
  id: "s1",
  tenantId: "t1",
  accessToken: "tok",
  linkedinTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString()
} as unknown as IntegrationSettings;

function mockFetch(body: unknown) {
  const fn = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe("LinkedIn client", () => {
  it("uses a version LinkedIn still supports (202511 and older are retired)", () => {
    expect(linkedinVersion).toMatch(/^20\d{2}(0[1-9]|1[0-2])$/);
    expect(Number(linkedinVersion)).toBeGreaterThanOrEqual(202611);
  });

  it("asks for posts, comments and replies, and for no member data", () => {
    expect(linkedinScope.split(" ").sort()).toEqual(["r_organization_social", "r_organization_social_feed", "rw_organization_admin", "w_organization_social", "w_organization_social_feed"]);
  });

  it("sends the version when it reads comments", async () => {
    const fetchMock = mockFetch({ elements: [{ $URN: "urn:li:comment:1", actor: "urn:li:person:a", message: { text: "hi" } }] });
    const comments = await listPostComments(settings, "urn:li:share:1");
    expect(comments[0]).toMatchObject({ commentId: "urn:li:comment:1", text: "hi", postUrn: "urn:li:share:1" });
    expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer tok", "LinkedIn-Version": linkedinVersion });
  });

  it("sends the version when it replies to a comment", async () => {
    const fetchMock = mockFetch({});
    await postCommentReply(settings, "urn:li:organization:1", "urn:li:share:1", "urn:li:comment:1", "شكرا");
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.headers).toMatchObject({ "LinkedIn-Version": linkedinVersion, "Content-Type": "application/json" });
    expect(JSON.parse(String(init.body))).toMatchObject({ actor: "urn:li:organization:1", parentComment: "urn:li:comment:1" });
  });
});
