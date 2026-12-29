import { describe, expect, it } from "vitest";
import { leadColumns, teamLeadNames } from "../lib/team-leads";

describe("a team's supervisors", () => {
  it("reads old teams with one supervisor or none", () => {
    expect(teamLeadNames({ lead: "سالم" })).toEqual(["سالم"]);
    expect(teamLeadNames({ lead: "", coLeads: "" })).toEqual([]);
    expect(teamLeadNames({ lead: "سالم", coLeads: "not json" })).toEqual(["سالم"]);
  });

  it("stores several, without blanks or repeats", () => {
    const stored = leadColumns({ leads: ["سالم", " نورة ", "", "سالم"] });
    expect(stored).toEqual({ lead: "سالم", coLeads: JSON.stringify(["نورة"]) });
    expect(teamLeadNames(stored)).toEqual(["سالم", "نورة"]);
    expect(leadColumns({ leads: [] })).toEqual({ lead: "", coLeads: "" });
  });

  it("keeps the other supervisors when the mobile app, which knows one, saves the team", () => {
    const current = leadColumns({ leads: ["سالم", "نورة", "فهد"] });
    expect(teamLeadNames(leadColumns({ lead: "سالم" }, current))).toEqual(["سالم", "نورة", "فهد"]);
    expect(teamLeadNames(leadColumns({ lead: "نورة" }, current))).toEqual(["نورة", "فهد"]);
    expect(teamLeadNames(leadColumns({ lead: "" }, current))).toEqual([]);
  });
});
