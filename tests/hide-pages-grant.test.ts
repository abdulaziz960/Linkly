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

describe("the integrations page in the first package", () => {
  const first = (grants = parseGrantKeys([]), activity?: Parameters<typeof applyActivity>[1]) => buildPlanAccess(INDIVIDUALS_PLAN, null, false, activity ? applyActivity(grants, activity, INDIVIDUALS_PLAN) : grants);

  it("is hidden for a client that is not an online store", () => {
    expect(first().hiddenViews).toContain("integrations");
    expect(first(parseGrantKeys([]), "other").hiddenViews).toContain("integrations");
  });

  it("stays for an online store, and for a client the platform team opened store linking for", () => {
    expect(first(parseGrantKeys([]), "store").hiddenViews).not.toContain("integrations");
    expect(first(parseGrantKeys(["feature:storeIntegrations"])).hiddenViews).not.toContain("integrations");
    // Opening the ad integrations (Lead Ads, conversion events) needs the page too.
    expect(first(parseGrantKeys(["feature:adEvents"])).hiddenViews).not.toContain("integrations");
  });

  it("does not touch the other packages", () => {
    expect(buildPlanAccess(REGULAR_PLAN, null, false, parseGrantKeys([])).hiddenViews).not.toContain("integrations");
  });
});
