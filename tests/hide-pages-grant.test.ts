import { describe, expect, it } from "vitest";
import { buildPlanAccess, encodeGrantKeys, grantableForPlan, INDIVIDUALS_PLAN, REGULAR_PLAN, parseGrantKeys } from "../lib/plan-access";
import { applyActivity } from "../lib/business-activity";

describe("hiding a page for one client", () => {
  it("keeps the keys it stores and reads them back", () => {
    const grants = parseGrantKeys(["hide:campaigns", "hide:tags", "catalog"]);
    expect(grants.hidden).toEqual(["campaigns", "tags"]);
    expect(encodeGrantKeys(grants)).toEqual(expect.arrayContaining(["hide:campaigns", "hide:tags", "catalog"]));
  });

  it("never hides the settings page, and ignores unknown pages", () => {
    expect(parseGrantKeys(["hide:settings", "hide:nothing"]).hidden).toBeUndefined();
  });

  it("takes a hidden page out of the client's menu", () => {
    const access = buildPlanAccess(REGULAR_PLAN, null, false, parseGrantKeys(["hide:campaigns"]));
    expect(access.hiddenViews).toContain("campaigns");
    expect(access.lockedViews).not.toContain("campaigns");
  });

  it("keeps the hidden pages of the business's kind as well as the ones hidden by hand", () => {
    const grants = applyActivity(parseGrantKeys(["hide:tags"]), "online", REGULAR_PLAN);
    expect(grants.hidden).toEqual(expect.arrayContaining(["branches", "tags"]));
  });

  it("offers every page the plan opens, and not the ones it locks or the settings page", () => {
    const { hideable } = grantableForPlan(INDIVIDUALS_PLAN, null);
    expect(hideable).toContain("inbox");
    expect(hideable).not.toContain("settings");
    expect(hideable).not.toContain("campaigns");
  });
});
