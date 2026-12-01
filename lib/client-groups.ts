// How the platform team classifies its clients in the admin panel. Pure values, shared by the server and the browser.

export const CLIENT_GROUPS = ["audience", "private"] as const;
export type ClientGroup = (typeof CLIENT_GROUPS)[number];
export type ClientGroupMap = Record<string, ClientGroup>;
export type ClientGroupFilter = "all" | ClientGroup | "none";

export const CLIENT_GROUP_LABELS: Record<ClientGroup, string> = { audience: "أودينس", private: "خاص" };
export const NO_CLIENT_GROUP_LABEL = "غير مصنف";

export function isClientGroup(value: unknown): value is ClientGroup {
  return CLIENT_GROUPS.includes(value as ClientGroup);
}

export function clientGroupLabel(group: ClientGroup | undefined) {
  return group ? CLIENT_GROUP_LABELS[group] : NO_CLIENT_GROUP_LABEL;
}

export function matchesClientGroup(group: ClientGroup | undefined, filter: ClientGroupFilter) {
  if (filter === "all") return true;
  return filter === "none" ? !group : group === filter;
}
