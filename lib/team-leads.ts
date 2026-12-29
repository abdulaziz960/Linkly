/**
 * A team can have several supervisors. The first is kept in `lead` (what older code and the mobile app read) and the others in
 * `coLeads`, a JSON list of names. Pure: also used in the browser.
 */
export type TeamLeadColumns = { lead: string; coLeads?: string | null };

export function parseCoLeads(value: string | null | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.filter((name): name is string => typeof name === "string" && Boolean(name.trim())) : [];
  } catch {
    return [];
  }
}

/** Every supervisor of a team, the first one first. */
export function teamLeadNames(team: TeamLeadColumns): string[] {
  return cleanNames([team.lead, ...parseCoLeads(team.coLeads)]);
}

function cleanNames(names: unknown[]): string[] {
  return Array.from(new Set(names.map((name) => (typeof name === "string" ? name.trim() : "")).filter(Boolean)));
}

/**
 * What to store for a request. `leads` is the full list. A client that only knows one supervisor (the mobile app) sends `lead`:
 * the other supervisors stay when it changes the first one, and choosing "no supervisor" there removes them all.
 */
export function leadColumns(body: { lead?: unknown; leads?: unknown }, current?: TeamLeadColumns): { lead: string; coLeads: string } {
  let names: string[];
  if (Array.isArray(body.leads)) names = cleanNames(body.leads);
  else {
    names = cleanNames([body.lead]);
    if (names.length && current) names = cleanNames([...names, ...parseCoLeads(current.coLeads)]);
  }
  return { lead: names[0] ?? "", coLeads: names.length > 1 ? JSON.stringify(names.slice(1)) : "" };
}
