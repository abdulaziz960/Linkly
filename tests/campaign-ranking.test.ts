import { describe, expect, it } from "vitest";
import { rankCampaigns } from "../lib/campaign-engagement";

const row = (name: string, counted: number, interacted: number) => ({ name, counted, interacted, interactRate: (interacted / counted) * 100 });

describe("best and weakest campaign", () => {
  it("compares the total who interacted, and leaves small tests out", () => {
    const result = rankCampaigns([row("test", 1, 1), row("empty test", 2, 0), row("a", 5000, 337), row("b", 300, 30)]);
    expect([result.best?.name, result.worst?.name, result.smallOnly]).toEqual(["a", "b", false]);
  });
  it("ranks the small ones, and says so, when there is nothing larger", () => {
    const result = rankCampaigns([row("x", 1, 1), row("y", 1, 0)]);
    expect([result.best?.name, result.worst?.name, result.smallOnly]).toEqual(["x", "y", true]);
  });
  it("has no weakest when only one campaign is large enough", () => {
    expect(rankCampaigns([row("a", 80, 5), row("test", 1, 0)]).worst).toBeNull();
  });
});
