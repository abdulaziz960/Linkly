import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/tiktok-accounts", () => ({ getTikTokAccountAuth: vi.fn() }));
vi.mock("../lib/tiktok-inbox", () => ({ storeTikTokMessage: vi.fn() }));
vi.mock("../lib/prisma", () => ({ prisma: { message: { findFirst: vi.fn() } } }));

import { hideTikTokComment, listTikTokComments, replyToTikTokComment, TikTokApiError } from "../lib/tiktok-comments";

function mockFetch(body: unknown, status = 200) {
  const fn = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe("TikTok comments client", () => {
  it("lists comments with the token in the Access-Token header", async () => {
    const fetchMock = mockFetch({ code: 0, data: { comments: [{ comment_id: "c1", text: "hi" }] } });
    const comments = await listTikTokComments("biz", "tok", "v1");
    expect(comments).toEqual([{ comment_id: "c1", text: "hi" }]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("business/comment/list/");
    expect(String(url)).toContain("business_id=biz");
    expect(String(url)).toContain("video_id=v1");
    expect((init as RequestInit).headers).toMatchObject({ "Access-Token": "tok" });
  });

  it("replies with a JSON body", async () => {
    const fetchMock = mockFetch({ code: 0, data: { comment_id: "r1" } });
    const result = await replyToTikTokComment("biz", "tok", "v1", "c1", "شكرا");
    expect(result.comment_id).toBe("r1");
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toEqual({ business_id: "biz", video_id: "v1", comment_id: "c1", text: "شكرا" });
  });

  it("hides with the HIDE action", async () => {
    const fetchMock = mockFetch({ code: 0 });
    await hideTikTokComment("biz", "tok", "v1", "c1");
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)).action).toBe("HIDE");
  });

  it("turns a TikTok error code into TikTokApiError", async () => {
    mockFetch({ code: 40001, message: "scope not authorized" });
    await expect(listTikTokComments("biz", "tok", "v1")).rejects.toThrow(TikTokApiError);
  });
});

describe("TikTok comment sync", () => {
  it("asks for video access with the comment scopes", async () => {
    const actual = await vi.importActual<typeof import("../lib/tiktok-accounts")>("../lib/tiktok-accounts");
    expect(actual.TIKTOK_ACCOUNT_SCOPES.split(",")).toEqual(expect.arrayContaining(["video.list", "comment.list", "comment.list.manage"]));
  });

  it("tells the workspace to authorize again when TikTok refuses the video list", async () => {
    const { getTikTokAccountAuth } = await import("../lib/tiktok-accounts");
    vi.mocked(getTikTokAccountAuth).mockResolvedValue({ businessId: "biz", accessToken: "tok" });
    mockFetch({ code: 40001, message: "scope not authorized" });
    const { syncTikTokComments } = await import("../lib/tiktok-comments");
    const result = await syncTikTokComments("t1");
    expect(result).toEqual({ ok: false, error: expect.stringContaining("أعد ربط") });
  });

  it("links every stored comment to the video it was written on", async () => {
    const { getTikTokAccountAuth } = await import("../lib/tiktok-accounts");
    const { storeTikTokMessage } = await import("../lib/tiktok-inbox");
    vi.mocked(getTikTokAccountAuth).mockResolvedValue({ businessId: "biz", accessToken: "tok" });
    const now = Date.now();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, data: { videos: [{ item_id: "v1", caption: "عرض الشتاء", share_url: "https://www.tiktok.com/@shop/video/v1" }] } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, data: { comments: [{ comment_id: "c1", user_id: "u1", text: "بكم؟", create_time: Math.floor(now / 1000) }] } })));
    vi.stubGlobal("fetch", fetchMock);
    const { syncTikTokComments } = await import("../lib/tiktok-comments");
    const result = await syncTikTokComments("t1", now);
    expect(result).toMatchObject({ ok: true, added: 1 });
    expect(vi.mocked(storeTikTokMessage)).toHaveBeenCalledWith(expect.objectContaining({
      source: { type: "tiktok_comment", id: "v1", url: "https://www.tiktok.com/@shop/video/v1", label: "فيديو: عرض الشتاء" }
    }));
  });
});
