import type { Employee, ViewKey } from "../app/dashboard/types";

export const allViewKeys: ViewKey[] = [
  "inbox",
  "operations",
  "contacts",
  "tags",
  "bot",
  "ai",
  "knowledgeBase",
  "automations",
  "campaigns",
  "emailPromotions",
  "segments",
  "pipeline",
  "adLinks",
  "templates",
  "quickReplies",
  "workHours",
  "reports",
  "analytics",
  "teams",
  "employees",
  "settings",
  "integrations",
  "developers",
  "branding",
  "catalog",
  "branches"
];

const employeeViewKeys = allViewKeys.filter((view) => view !== "operations" && view !== "analytics");

export const permissionViewMap: Array<{ keyword: string; views: ViewKey[] }> = [
  { keyword: "محادثات", views: ["inbox"] },
  { keyword: "عملاء", views: ["contacts"] },
  { keyword: "وسوم", views: ["tags"] },
  { keyword: "قوالب", views: ["templates"] },
  { keyword: "ردود", views: ["quickReplies"] },
  { keyword: "منتجات", views: ["catalog"] },
  { keyword: "فروع", views: ["branches"] },
  { keyword: "رد آلي", views: ["bot", "knowledgeBase", "ai"] },
  { keyword: "أتمتة", views: ["automations"] },
  { keyword: "حملات", views: ["campaigns", "emailPromotions", "segments", "pipeline", "adLinks"] },
  { keyword: "ساعات", views: ["workHours"] },
  // Reception staff of a clinic: the appointments live in the leads section, without needing campaigns.
  { keyword: "مواعيد", views: ["pipeline"] },
  { keyword: "تقارير", views: ["reports"] },
  { keyword: "فرق", views: ["teams"] },
  { keyword: "موظفين", views: ["employees"] },
  { keyword: "صلاحيات", views: ["employees"] },
  { keyword: "ربط", views: ["settings", "integrations", "developers", "branding"] }
];

/**
 * Whether a permission can mean anything to this workspace: it opens at least one section its package and business
 * include. One that opens no section of its own (none is mapped) is always offered.
 */
export function isPermissionOffered(unavailable: readonly ViewKey[], permission: string): boolean {
  const views = permissionViewMap.filter((entry) => permission.includes(entry.keyword)).flatMap((entry) => entry.views);
  // The leads section and the ad links are listed under campaigns too, but alone they do not make that permission useful.
  const own = permission.includes("حملات") ? views.filter((view) => view !== "pipeline" && view !== "adLinks") : views;
  return !own.length || own.some((view) => !unavailable.includes(view));
}

export function computeAllowedViews(role: string, permissions: string): ViewKey[] {
  if (role === "مالك الحساب") return allViewKeys;
  // The AI analytics belong to the owner and supervisors, whatever the written permissions are.
  const supervisor: ViewKey[] = role === "مشرف" ? ["analytics"] : [];
  if (permissions === "الكل") return [...employeeViewKeys, ...supervisor];

  const views = new Set<ViewKey>();
  permissionViewMap.forEach((permission) => {
    if (permissions.includes(permission.keyword)) {
      permission.views.forEach((view) => views.add(view));
    }
  });

  return [...(views.size ? Array.from(views) : (["inbox"] as ViewKey[])), ...supervisor];
}

/**
 * Whether a given role/permissions combination grants Owner-equivalent
 * access (full conversation visibility via role, or every dashboard view).
 * Delegates to computeAllowedViews rather than checking permissions==="الكل"
 * directly, since a permissions string that happens to contain every
 * individual keyword also resolves to every view without ever equaling
 * the literal "الكل" flag - that bypass must be caught here too. Only an
 * existing Owner may grant this to a new or existing employee - see
 * app/api/employees/route.ts.
 */
export function isOwnerEquivalentGrant(role: string, permissions: string): boolean {
  if (role === "مالك الحساب") return true;
  return computeAllowedViews(role, permissions).length === employeeViewKeys.length;
}

/**
 * Conversation visibility is strictly role-based: only the account owner
 * sees every conversation. The "الكل" employee permission grants access to
 * every app section/menu - it's a feature-access flag, not a data-scope
 * grant, so it must not also unlock other employees' conversations.
 */
export function canSeeAllConversations(role: string, _employee?: Pick<Employee, "permissions">) {
  void _employee;
  return role === "مالك الحساب";
}
