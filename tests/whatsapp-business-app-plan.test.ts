import { describe, expect, it } from "vitest";
import { ACTIVITY_START_PLAN, BUSINESS_ACTIVITIES, applyActivity, whatsappApiNumberPlan } from "../lib/business-activity";
import { INDIVIDUALS_PLAN, NO_GRANTS, PLAN_ORDER, REGULAR_PLAN, SMALL_ORG_PLAN, buildPlanAccess, parseGrantKeys } from "../lib/plan-access";
import { activityComparisonRows, activityPlanItems } from "../lib/activity-pricing";
import { WHATSAPP_ONE_WAY, WHATSAPP_TWO_WAYS, getPlanDisplayItems } from "../lib/plan-features";
import { WHATSAPP_API_ROW } from "../lib/plan-comparison";

const row = (name: string) => ({ name, employeeLimit: 3, allowedChannels: "whatsapp", messageQuota: 1000 });
const allows = (plan: string, grants = NO_GRANTS) => buildPlanAccess(plan, "whatsapp", false, grants).whatsappApiNumber;

describe("the WhatsApp API number, by package (the Business app is in every package)", () => {
  it("is left out of each business's first package and included in the next", () => {
    for (const activity of BUSINESS_ACTIVITIES) {
      const first = ACTIVITY_START_PLAN[activity];
      const second = whatsappApiNumberPlan(activity);
      expect(second).toBe(PLAN_ORDER[PLAN_ORDER.indexOf(first) + 1]);
      expect(allows(first, applyActivity(NO_GRANTS, activity, first)), activity).toBe(false);
      expect(allows(second, applyActivity(NO_GRANTS, activity, second)), activity).toBe(true);
      expect(activityPlanItems(activity, row(first), "ar")).toContain(WHATSAPP_ONE_WAY.ar);
      expect(activityPlanItems(activity, row(first), "ar")).not.toContain(WHATSAPP_TWO_WAYS.ar);
      expect(activityPlanItems(activity, row(second), "en")).toContain(WHATSAPP_TWO_WAYS.en);
      const cells = activityComparisonRows(activity).find((item) => item.ar === WHATSAPP_API_ROW.ar)!.cells!;
      expect(cells).toEqual(PLAN_ORDER.map((_, index) => index > PLAN_ORDER.indexOf(first)));
    }
  });

  it("starts after Individuals where no business is recorded, and can be opened by the platform team", () => {
    expect(allows(INDIVIDUALS_PLAN)).toBe(false);
    expect(allows(REGULAR_PLAN)).toBe(true);
    expect(allows("باقة خاصة")).toBe(true);
    expect(getPlanDisplayItems(row(INDIVIDUALS_PLAN), "ar")).toContain(WHATSAPP_ONE_WAY.ar);
    expect(getPlanDisplayItems(row(REGULAR_PLAN), "ar")).toContain(WHATSAPP_TWO_WAYS.ar);
    expect(getPlanDisplayItems(row(SMALL_ORG_PLAN), "ar")).not.toContain(WHATSAPP_TWO_WAYS.ar);
    const opened = parseGrantKeys(["feature:whatsappApiNumber"]);
    expect(allows(INDIVIDUALS_PLAN, opened)).toBe(true);
    expect(allows(REGULAR_PLAN, applyActivity(opened, "clinic", REGULAR_PLAN))).toBe(true);
  });
});
