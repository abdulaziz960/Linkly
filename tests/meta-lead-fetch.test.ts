import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchMetaLead } from "../lib/meta-leads";

const answers = [{ name: "phone_number", values: ["+966500000001"] }];
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("reading a submitted lead from Meta", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the campaign names when Meta gives them", async () => {
    const fetchMock = vi.fn(async () => reply(200, { field_data: answers, campaign_name: "حملة" }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await fetchMetaLead("1", "token"))?.campaign_name).toBe("حملة");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still gets the answers when Meta refuses the ad fields", async () => {
    const fetchMock = vi.fn(async (url: URL) => url.searchParams.get("fields")?.includes("campaign_name")
      ? reply(400, { error: { message: "(#200) Requires ads permission" } })
      : reply(200, { field_data: answers }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await fetchMetaLead("1", "token"))?.field_data).toEqual(answers);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up when the lead itself is refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(400, { error: { message: "no" } })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await fetchMetaLead("1", "token")).toBeNull();
  });
});
