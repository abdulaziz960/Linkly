import { afterEach, describe, expect, it, vi } from "vitest";
import { previewChannelsFor } from "../lib/channel-preview";

describe("channels opened early for a reviewer account", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("opens nothing when the setting is missing or empty", () => {
    vi.stubEnv("LINKEDIN_PREVIEW_EMAILS", undefined);
    expect(previewChannelsFor("reviewer@example.com")).toEqual([]);
    vi.stubEnv("LINKEDIN_PREVIEW_EMAILS", " , ");
    expect(previewChannelsFor("reviewer@example.com")).toEqual([]);
    expect(previewChannelsFor("")).toEqual([]);
  });

  it("opens LinkedIn for a named account only, whatever the letter case", () => {
    vi.stubEnv("LINKEDIN_PREVIEW_EMAILS", "Reviewer@Example.com, second@example.com");
    expect(previewChannelsFor("reviewer@example.com")).toEqual(["linkedin"]);
    expect(previewChannelsFor("second@example.com")).toEqual(["linkedin"]);
    expect(previewChannelsFor("other-reviewer@example.com")).toEqual([]);
    expect(previewChannelsFor(null)).toEqual([]);
  });
});
