// Fine-grained access for platform team members. Pure helpers (no DB) so the
// rules can be unit tested and shared by the server and the UI.

export const ADMIN_PERMISSIONS = ["clients", "billing", "support", "content", "team", "tech"] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<AdminPermission, { label: string; hint: string }> = {
  clients: { label: "العملاء", hint: "عرض العملاء وملفاتهم وتعديل اشتراكاتهم والملاحظات الداخلية." },
  billing: { label: "الإيرادات", hint: "المدفوعات والباقات وأكواد الخصم وإنشاء روابط الدفع." },
  support: { label: "الدعم والتطوير", hint: "تذاكر الدعم الفني واقتراحات التطوير، ودخول محادثات لنكلي ولوحة التحكم." },
  content: { label: "المحتوى", hint: "المدونة، صفحات الحلول، الصفحات، الصفحات القانونية، الأسئلة الشائعة، نصوص الرئيسية، SEO الصفحات، والتحويلات، وتحليلات زيارات الموقع." },
  team: { label: "الفريق والتدقيق", hint: "إدارة أعضاء الفريق وصلاحياتهم وسجل التدقيق، ودخول محادثات لنكلي ولوحة التحكم." },
  tech: { label: "التقنية", hint: "سجلات النشاط التشغيلية، الاستخدام، وطلبات التطوير، وتحليلات زيارات الموقع." }
};

export const PERMISSION_PRESETS: { id: string; label: string; permissions: AdminPermission[] }[] = [
  { id: "owner", label: "مدير كامل", permissions: [...ADMIN_PERMISSIONS] },
  { id: "accountant", label: "محاسب", permissions: ["billing"] },
  { id: "finance", label: "مالية (مع العملاء)", permissions: ["clients", "billing"] },
  { id: "support", label: "دعم فني", permissions: ["clients", "support"] },
  { id: "seo", label: "SEO ومحتوى", permissions: ["content"] },
  { id: "developer", label: "مبرمج", permissions: ["tech"] }
];

/** Stored value -> permission list. "*" or an empty/absent value means full access (the pre-existing behaviour). */
export function parseAdminPermissions(raw: string | null | undefined): AdminPermission[] {
  const value = (raw ?? "").trim();
  if (!value || value === "*") return [...ADMIN_PERMISSIONS];
  return ADMIN_PERMISSIONS.filter((permission) => value.split(",").map((item) => item.trim()).includes(permission));
}

export function serializeAdminPermissions(permissions: readonly string[]): string {
  const valid = ADMIN_PERMISSIONS.filter((permission) => permissions.includes(permission));
  return valid.length === ADMIN_PERMISSIONS.length ? "*" : valid.join(",");
}

export function hasAdminPermission(permissions: readonly AdminPermission[], needed: AdminPermission) {
  return permissions.includes(needed);
}

// Which permission each admin page needs. Longest matching prefix wins; paths
// not listed (overview, settings) are open to every team member. A rule may
// list several permissions - holding any one of them is enough (the first is
// the primary one, shown in the "no access" message).
const BASE = "/linkly-admin007";
const PATH_RULES: [string, AdminPermission | AdminPermission[]][] = [
  [`${BASE}/clients`, "clients"],
  [`${BASE}/alerts`, "clients"],
  [`${BASE}/analytics`, ["content", "tech"]],
  [`${BASE}/usage`, ["clients", "tech"]],
  [`${BASE}/storage`, ["clients", "tech"]],
  [`${BASE}/payments`, "billing"],
  [`${BASE}/finance`, "billing"],
  [`${BASE}/plans`, "billing"],
  [`${BASE}/discount-codes`, "billing"],
  [`${BASE}/support`, "support"],
  [`${BASE}/development`, ["support", "tech"]],
  [`${BASE}/logs`, "tech"],
  [`${BASE}/blog`, "content"],
  [`${BASE}/solutions`, "content"],
  [`${BASE}/pages`, "content"],
  [`${BASE}/legal-pages`, "content"],
  [`${BASE}/faq`, "content"],
  [`${BASE}/our-clients`, "content"],
  [`${BASE}/redirects`, "content"],
  [`${BASE}/page-seo`, "content"],
  [`${BASE}/landing`, "content"],
  [`${BASE}/team`, "team"],
  [`${BASE}/admin-actions`, "team"],
  [`${BASE}/quotes`, "billing"],
  [`${BASE}/meetings`, "clients"],
  // Linkly's own workspace (conversations, customers, settings): not for every team member.
  ["/dashboard", ["support", "team"]]
];

/**
 * Whether a team member may enter Linkly's own workspace. Every member's account lives in that workspace, so without
 * this a writer or an accountant would read the company's conversations and change its settings.
 */
export function mayOpenLinklyWorkspace(permissions: readonly AdminPermission[]) {
  return canAccessPath(permissions, "/dashboard");
}

/**
 * An account that was invited to the platform team and then removed from it. It was created inside Linkly's own
 * workspace as its owner, so without this it would keep that access after removal. (Someone later added to a
 * workspace as an employee has another role or workspace and is not matched.)
 */
export function isRemovedPlatformMember(user: { id: string; tenantId: string; role: string; isPlatformAdmin: number }) {
  return user.isPlatformAdmin !== 1 && user.id.startsWith("user-platform-") && user.tenantId === "tenant-demo" && user.role === "مالك الحساب";
}

function rulesForPath(address: string): AdminPermission[] | null {
  const pathname = address.split("?")[0];
  const match = PATH_RULES.filter(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`)).sort((a, b) => b[0].length - a[0].length)[0];
  return match ? (Array.isArray(match[1]) ? match[1] : [match[1]]) : null;
}

/** The primary permission a page needs, or null when every team member may open it. */
export function permissionForPath(pathname: string): AdminPermission | null {
  return rulesForPath(pathname)?.[0] ?? null;
}

export function canAccessPath(permissions: readonly AdminPermission[], pathname: string) {
  const needed = rulesForPath(pathname);
  return needed === null || needed.some((permission) => permissions.includes(permission));
}

/**
 * Validates a permission change for a team member. At least one member must
 * keep the "team" permission, otherwise nobody could manage the team again.
 */
export function validatePermissionChange(input: { targetId: string; next: AdminPermission[]; teamManagerIds: string[] }): string | null {
  if (input.next.length === 0) return "اختر صلاحية واحدة على الأقل، أو أزل العضو من الفريق.";
  const remainingManagers = input.teamManagerIds.filter((id) => id !== input.targetId).length + (input.next.includes("team") ? 1 : 0);
  if (remainingManagers === 0) return "لا يمكن إزالة صلاحية «الفريق والتدقيق» من آخر عضو يملكها.";
  return null;
}
