"use client";

import { confirmDialog } from "../../../lib/ui-dialogs";

import { Fragment, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import type { Conversation, Employee, Team } from "../types";
import { KpiRow, PageHero } from "../components/PageHero";
import { useLanguage } from "../i18n";
import CustomSelect from "../../components/CustomSelect";
import { sanitizeCsvCell } from "../../../lib/csv-export";
import RemoveEmployeeDialog from "../components/RemoveEmployeeDialog";
import { usePlanAccess } from "../plan-access-context";
import { isPermissionOffered } from "../../../lib/permissions";

type EmployeeFormState = {
  id?: string;
  name: string;
  email: string;
  role: Employee["role"];
  status: Employee["status"];
  permissions: string[];
};

export const permissionOptions = [
  "المحادثات",
  "العملاء",
  "المواعيد",
  "قنوات التواصل",
  "الوسوم",
  "الرد الآلي",
  "الحملات",
  "التقارير",
  "المنتجات",
  "الفروع",
  "الفرق",
  "الموظفين",
  "الإعدادات والربط"
];

export function permissionLabel(permission: string, t: (ar: string, en: string) => string) {
  const labels: Record<string, string> = {
    "المحادثات": t("المحادثات", "Conversations"),
    "العملاء": t("العملاء", "Customers"),
    "المواعيد": t("المواعيد والعملاء المحتملون", "Appointments & leads"),
    "قنوات التواصل": t("قنوات التواصل", "Channels"),
    "الوسوم": t("الوسوم", "Tags"),
    "الرد الآلي": t("الرد الآلي", "Auto-Reply"),
    "الحملات": t("الحملات", "Campaigns"),
    "التقارير": t("التقارير", "Reports"),
    "المنتجات": t("المنتجات", "Products"),
    "الفروع": t("الفروع", "Branches"),
    "الفرق": t("الفرق", "Teams"),
    "الموظفين": t("الموظفين", "Employees"),
    "الإعدادات والربط": t("الإعدادات والربط", "Settings & Integrations")
  };
  return labels[permission] ?? permission;
}

export function employeeStatusLabel(status: string, t: (ar: string, en: string) => string) {
  if (status === "متصل") return t("متصل", "Online");
  if (status === "مشغول") return t("مشغول", "Busy");
  return t("غير متصل", "Offline");
}

export function employeeRoleLabel(role: string, t: (ar: string, en: string) => string) {
  if (role === "مالك الحساب") return t("مالك الحساب", "Account Owner");
  if (role === "مشرف") return t("مشرف", "Supervisor");
  return t("موظف دعم", "Support Agent");
}

export function parsePermissions(permissions: string) {
  if (permissions === "الكل") return permissionOptions;
  if (permissions.includes("+")) return permissions.split("+").map((permission) => permission.trim()).filter(Boolean);
  if (permissions.endsWith(" فقط")) return [permissions.replace(" فقط", "")];
  return permissions ? [permissions] : [];
}

/** The permissions string ("الكل", "المحادثات فقط" or "a + b") as readable text in the UI language. */
export function permissionsText(permissions: string, t: (ar: string, en: string) => string) {
  if (permissions === "الكل") return t("الكل", "All");
  return parsePermissions(permissions).map((permission) => permissionLabel(permission, t)).join(t(" + ", " + "));
}

export function formatPermissions(permissions: string[]) {
  if (permissions.length === permissionOptions.length) return "الكل";
  if (permissions.length === 1) return `${permissions[0]} فقط`;
  return permissions.join(" + ");
}

// The all-time average, unlike Reports' employee table which is scoped to
// whatever date range is selected there - an employee's profile here should
// reflect their overall rating regardless of when it was earned.
function employeeOverallRating(employee: Employee, conversations: Conversation[]) {
  const rated = conversations.filter((conversation) => conversation.ratingEmployee === employee.name && conversation.rating);
  if (!rated.length) return null;
  const average = rated.reduce((sum, conversation) => sum + (conversation.rating || 0), 0) / rated.length;
  return { average: Math.round(average * 10) / 10, count: rated.length };
}

function formatLoginDate(iso: string, language: "ar" | "en") {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(language === "ar" ? "ar-SA-u-nu-latn" : "en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" }).format(date);
}

export default function EmployeesView({
  employees,
  conversations,
  teams = [],
  onRefreshData
}: {
  employees: Employee[];
  conversations: Conversation[];
  teams?: Team[];
  onRefreshData: () => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const { access } = usePlanAccess();
  // Only permissions for sections this workspace has.
  const offeredPermissions = permissionOptions.filter((permission) => isPermissionOffered([...access.lockedViews, ...access.hiddenViews], permission));
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState("");
  const [removing, setRemoving] = useState<Employee | null>(null);
  const teamsByEmployee = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const team of teams) for (const memberId of team.memberIds) map.set(memberId, [...(map.get(memberId) || []), team.name]);
    return map;
  }, [teams]);
  const visibleEmployees = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? employees.filter((employee) => employee.name.toLowerCase().includes(query) || employee.email.toLowerCase().includes(query)) : employees;
  }, [employees, search]);
  const emptyForm = useMemo<EmployeeFormState>(
    () => ({
      name: "",
      email: "",
      role: "موظف دعم",
      status: "متصل",
      permissions: ["المحادثات"]
    }),
    []
  );
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<EmployeeFormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activationUrl, setActivationUrl] = useState("");
  const [rowBusyId, setRowBusyId] = useState("");
  // At the plan's limit a message on top says how to get more: only the Linkly team adds users beyond the plan.
  const [limitReached, setLimitReached] = useState<{ used: number; limit: number; contactUrl: string } | null>(null);
  // Replaces the add form when it is opened at the limit, not when the last allowed employee was just saved in it.
  const [formBlocked, setFormBlocked] = useState(false);
  const [listNotice, setListNotice] = useState("");
  const [listError, setListError] = useState("");

  const checkLimit = useCallback(async () => {
    const result = (await fetch("/api/employees/limit", { cache: "no-store" }).then((response) => response.json()).catch(() => null)) as { ok?: boolean; data?: { used: number; limit: number; contactUrl: string } } | null;
    return result?.ok && result.data && result.data.used >= result.data.limit ? result.data : null;
  }, []);
  useEffect(() => { void checkLimit().then(setLimitReached); }, [checkLimit, employees.length]);

  function openCreateForm() {
    setFormBlocked(Boolean(limitReached));
    void checkLimit().then((reached) => { setLimitReached(reached); setFormBlocked(Boolean(reached)); });
    setError("");
    setNotice("");
    setActivationUrl("");
    setForm(emptyForm);
    setFormOpen(true);
  }

  function openEditForm(employee: Employee) {
    setError("");
    setNotice("");
    setActivationUrl("");
    setForm({
      id: employee.id,
      name: employee.name,
      email: employee.email,
      role: employee.role,
      status: employee.status,
      permissions: parsePermissions(employee.permissions)
    });
    setFormOpen(true);
  }

  function togglePermission(permission: string) {
    setForm((current) => {
      const exists = current.permissions.includes(permission);
      const permissions = exists
        ? current.permissions.filter((item) => item !== permission)
        : [...current.permissions, permission];

      return {
        ...current,
        permissions: permissions.length ? permissions : [permission]
      };
    });
  }

  function toggleAllPermissions() {
    setForm((current) => ({
      ...current,
      permissions: offeredPermissions.every((permission) => current.permissions.includes(permission)) ? ["المحادثات"] : offeredPermissions
    }));
  }

  async function submitEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");

    const response = await fetch(form.id ? `/api/employees/${form.id}` : "/api/employees", {
      method: form.id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.name,
        email: form.email,
        role: form.role,
        status: form.status,
        permissions: formatPermissions(offeredPermissions.every((permission) => form.permissions.includes(permission)) ? permissionOptions : form.permissions)
      })
    });
    const payload = (await response.json()) as {
      ok: boolean;
      error?: string;
      data?: Employee & { inviteDelivery?: { message?: string; activationUrl?: string } };
    };

    if (!payload.ok) {
      setError(payload.error || t("تعذر حفظ الموظف", "Could not save the employee"));
      if (!form.id && response.status === 403) {
        const reached = await checkLimit();
        setLimitReached(reached);
        setFormBlocked(Boolean(reached));
      }
      setSaving(false);
      return;
    }

    await onRefreshData();
    setSaving(false);
    if (form.id) {
      setFormOpen(false);
      return;
    }

    setNotice(payload.data?.inviteDelivery?.message || t("تم حفظ الموظف.", "Employee saved."));
    setActivationUrl(payload.data?.inviteDelivery?.activationUrl || "");
    window.setTimeout(() => setNotice(""), 3000);
  }

  async function resendInvite(employee: Employee) {
    setListError("");
    setListNotice("");
    setRowBusyId(employee.id);
    try {
      const response = await fetch(`/api/employees/${employee.id}/resend-invite`, { method: "POST" });
      const payload = (await response.json()) as { ok: boolean; error?: string; data?: { inviteDelivery?: { message?: string; activationUrl?: string } } };
      if (!payload.ok) {
        setListError(payload.error || t("تعذر إعادة إرسال الدعوة", "Could not resend the invitation"));
        return;
      }
      setListNotice(payload.data?.inviteDelivery?.message || t("تم إرسال الدعوة من جديد.", "The invitation was resent."));
      setActivationUrl(payload.data?.inviteDelivery?.activationUrl || "");
    } finally {
      setRowBusyId("");
    }
  }

  async function toggleEmployeeDisabled(employee: Employee) {
    const disabling = !employee.disabled;
    const confirmMessage = disabling
      ? t(
          `تعطيل حساب ${employee.name}؟ سيفقد الوصول فورًا، لكن ولا شي ينحذف - تقدر تفعّله أي وقت.`,
          `Disable ${employee.name}'s account? They'll lose access immediately, but nothing is deleted - you can re-enable them any time.`
        )
      : t(`تفعيل حساب ${employee.name} من جديد؟`, `Re-enable ${employee.name}'s account?`);
    if (!(await confirmDialog(confirmMessage, { cancelLabel: t("تراجع", "Cancel") }))) return;

    setListError("");
    setListNotice("");
    setRowBusyId(employee.id);
    try {
      const response = await fetch(`/api/employees/${employee.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: employee.name,
          email: employee.email,
          role: employee.role,
          status: employee.status,
          permissions: employee.permissions,
          disabled: disabling
        })
      });
      const payload = (await response.json()) as { ok: boolean; error?: string };
      if (!payload.ok) {
        setListError(payload.error || t("تعذر تحديث حالة الموظف", "Could not update the employee's status"));
        return;
      }
      await onRefreshData();
    } finally {
      setRowBusyId("");
    }
  }

  function exportEmployees() {
    const header = [
      t("الموظف", "Employee"),
      t("البريد الإلكتروني", "Email"),
      t("الدور", "Role"),
      t("الحالة", "Status"),
      t("الصلاحيات", "Permissions"),
      t("التقييم", "Rating")
    ];
    const rows = employees.map((employee) => {
      const rating = employeeOverallRating(employee, conversations);
      return [
        employee.name,
        employee.email,
        employee.role,
        employee.status,
        employee.permissions,
        rating ? `${rating.average} (${rating.count})` : t("غير متاح", "N/A")
      ];
    });
    downloadCsv("employees.csv", header, rows);
  }

  const removingOpenCount = removing ? conversations.filter((conversation) => conversation.assignee === removing.name && conversation.status !== "closed").length : 0;
  return (
    <section className="page-stack">
      {removing ? (
        <RemoveEmployeeDialog
          employee={removing}
          openCount={removingOpenCount}
          candidates={employees.filter((employee) => employee.id !== removing.id && !employee.disabled)}
          onClose={() => setRemoving(null)}
          onDone={(message) => { setRemoving(null); setListNotice(message); void onRefreshData(); }}
        />
      ) : null}
      <PageHero
        eyebrow={t("الموظفون والفرق", "TEAM")}
        title={t("الموظفون والصلاحيات", "Employees & permissions")}
        description={t("أضف فريقك وحدد دور كل موظف وصلاحياته وفريقه.", "Add your team and set each employee's role, permissions and team.")}
        chips={[t(`${employees.length} موظف`, `${employees.length} employees`), t(`${employees.filter((employee) => employee.status === "متصل").length} متصل`, `${employees.filter((employee) => employee.status === "متصل").length} online`)]}
      >
        <label className="camp-hero-search"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("بحث بالاسم أو البريد...", "Search by name or email...")} aria-label={t("بحث", "Search")} /></label>
        <button className="camp-hero-new camp-hero-ghost" type="button" onClick={exportEmployees}>{t("تصدير", "Export")}</button>
        <button className="camp-hero-new" type="button" onClick={openCreateForm}>＋ {t("إضافة موظف", "Add Employee")}</button>
      </PageHero>
      {limitReached ? (
        <div className="panel" role="status" data-testid="employees-limit" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "14px 18px", background: "#fff8e6", border: "1px solid #f2d48a", color: "#5c4300" }}>
          <span><b>{t("وصلت لحد الموظفين في باقتك", "You reached your plan's employee limit")} ({limitReached.used}/{limitReached.limit}).</b> {t("تبغى تضيف أكثر؟ تواصل معنا ونرفع لك الحد.", "Need more? Contact us and we will raise it.")}</span>
          <a className="btn primary" style={{ textDecoration: "none" }} href={limitReached.contactUrl} target="_blank" rel="noopener noreferrer">{t("تواصل معنا", "Contact us")}</a>
        </div>
      ) : null}
      <KpiRow items={[
        { tone: "t", label: t("إجمالي الموظفين", "Total employees"), value: employees.length },
        { tone: "g", label: t("متصلون", "Online"), value: employees.filter((employee) => employee.status === "متصل").length },
        { tone: "o", label: t("مشغولون", "Busy"), value: employees.filter((employee) => employee.status === "مشغول").length },
        { tone: "p", label: t("بانتظار التفعيل", "Pending activation"), value: employees.filter((employee) => employee.pendingActivation).length }
      ]} />
      <div className="panel">
        {listNotice ? <p className="form-success">{listNotice}</p> : null}
        {listError ? <p className="form-error">{listError}</p> : null}
        {!formOpen && activationUrl ? (
          <a className="activation-link" href={activationUrl} target="_blank" rel="noreferrer">
            {t("فتح رابط التفعيل", "Open Activation Link")}
          </a>
        ) : null}
        <div className="panel-body table-wrap">
          <table className="mobile-card-table">
            <thead>
              <tr>
                <th>{t("الموظف", "Employee")}</th>
                <th>{t("الدور", "Role")}</th>
                <th>{t("الفرق", "Teams")}</th>
                <th>{t("الحالة", "Status")}</th>
                <th>{t("الصلاحيات", "Permissions")}</th>
                <th>{t("التقييم", "Rating")}</th>
                <th>{t("إجراء", "Action")}</th>
              </tr>
            </thead>
            <tbody>
              {visibleEmployees.map((employee) => {
                const rating = employeeOverallRating(employee, conversations);
                const expanded = expandedId === employee.id;
                return (
                <Fragment key={employee.id}>
                <tr className={expanded ? "is-expanded" : ""}>
                  <td data-label={t("الموظف", "Employee")}>
                    <b>{employee.name}</b>
                    <span className="table-subtitle">{employee.email}</span>
                  </td>
                  <td data-label={t("الدور", "Role")}>{employeeRoleLabel(employee.role, t)}</td>
                  <td data-label={t("الفرق", "Teams")}>{(teamsByEmployee.get(employee.id) || []).join("، ") || "-"}</td>
                  <td data-label={t("الحالة", "Status")}>
                    {employee.disabled ? (
                      <span className="state danger">{t("معطّل", "Disabled")}</span>
                    ) : employee.pendingActivation ? (
                      <div className="status-with-action">
                        <span className="state warn">{t("الدعوة معلقة", "Invitation Pending")}</span>
                        <button className="link-action" type="button" disabled={rowBusyId === employee.id} onClick={() => resendInvite(employee)}>
                          {rowBusyId === employee.id ? t("جاري الإرسال…", "Sending…") : t("إعادة إرسال الدعوة", "Resend Invitation")}
                        </button>
                      </div>
                    ) : (
                      <span className={employee.status === "متصل" ? "state online" : employee.status === "مشغول" ? "state busy" : "state offline"}>{employeeStatusLabel(employee.status, t)}</span>
                    )}
                  </td>
                  <td data-label={t("الصلاحيات", "Permissions")}><span className="permissions-cell" title={permissionsText(employee.permissions, t)}>{permissionsText(employee.permissions, t)}</span></td>
                  <td data-label={t("التقييم", "Rating")}>{rating ? <span className="employee-rating">⭐ {rating.average} <small>({rating.count})</small></span> : <span className="table-subtitle">{t("غير متاح", "N/A")}</span>}</td>
                  <td data-label={t("إجراء", "Action")} className="row-actions">
                    <button className="btn soft" type="button" aria-expanded={expanded} onClick={() => setExpandedId(expanded ? "" : employee.id)}>{expanded ? t("إخفاء التفاصيل", "Hide details") : t("التفاصيل", "Details")}</button>
                    <button className="btn soft" type="button" onClick={() => openEditForm(employee)}>{t("تعديل", "Edit")}</button>
                    {employee.role !== "مالك الحساب" ? (
                      <button
                        className={employee.disabled ? "btn soft" : "btn danger"}
                        type="button"
                        disabled={rowBusyId === employee.id}
                        onClick={() => toggleEmployeeDisabled(employee)}
                      >
                        {rowBusyId === employee.id
                          ? t("جاري التحديث…", "Updating…")
                          : employee.disabled
                            ? t("تفعيل", "Enable")
                            : t("تعطيل", "Disable")}
                      </button>
                    ) : null}
                    {employee.role !== "مالك الحساب" ? (
                      <button className="btn soft" type="button" disabled={rowBusyId === employee.id} onClick={() => setRemoving(employee)}>{t("إزالة", "Remove")}</button>
                    ) : null}
                  </td>
                </tr>
                {expanded ? (
                  <tr className="user-detail-row">
                    <td colSpan={7}>
                      <dl className="user-detail-grid">
                        <div><dt>{t("آخر IP دخول", "Last login IP")}</dt><dd dir="ltr">{employee.lastLoginIp || "-"}</dd></div>
                        <div><dt>{t("تاريخ آخر دخول", "Last login")}</dt><dd dir="ltr">{formatLoginDate(employee.lastLoginAt || "", language) || "-"}</dd></div>
                        <div><dt>{t("الحساب", "Account")}</dt><dd>{employee.hasAccount ? <span className="state ok">{t("مفعّل", "Activated")}</span> : <span className="state warn">{t("بانتظار التفعيل", "Pending activation")}</span>}</dd></div>
                      </dl>
                    </td>
                  </tr>
                ) : null}
                </Fragment>
                );
              })}
              {!visibleEmployees.length ? <tr><td colSpan={7}><div className="campaign-empty"><strong>{t("لا يوجد مستخدمون مطابقون", "No matching users")}</strong></div></td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>

      {formOpen && !form.id && formBlocked && limitReached ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setFormOpen(false)}>
          <div className="account-modal form-modal" role="dialog" aria-modal="true" aria-label={t("زيادة عدد الموظفين", "Add more employees")} onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <button className="icon-btn icon-btn-close" type="button" aria-label={t("إغلاق", "Close")} onClick={() => setFormOpen(false)}>×</button>
              <h2>{t("وصلت لحد الموظفين في باقتك", "You reached your plan's employee limit")}</h2>
            </header>
            <div className="account-modal-body">
              <p>{t(`عندك ${limitReached.used} من ${limitReached.limit}. تواصل معنا ونضيف لك موظفين، وسعرهم يدخل في فاتورتك القادمة.`, `You have ${limitReached.used} of ${limitReached.limit}. Contact us and we will add more; their price joins your next invoice.`)}</p>
            </div>
            <footer className="modal-foot">
              <button className="btn soft" type="button" onClick={() => setFormOpen(false)}>{t("إلغاء", "Cancel")}</button>
              <a className="btn primary" style={{ textDecoration: "none" }} href={limitReached.contactUrl} target="_blank" rel="noopener noreferrer">{t("تواصل معنا", "Contact us")}</a>
            </footer>
          </div>
        </div>
      ) : formOpen ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setFormOpen(false)}>
          <form className="account-modal form-modal" role="dialog" aria-modal="true" aria-label={t("حفظ موظف", "Save employee")} onSubmit={submitEmployee} onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <button className="icon-btn icon-btn-close" type="button" aria-label={t("إغلاق", "Close")} onClick={() => setFormOpen(false)}>×</button>
              <h2>{form.id ? t("تعديل موظف", "Edit Employee") : t("إضافة موظف", "Add Employee")}</h2>
            </header>
            {notice ? <p className="form-success modal-top-notice">{notice}</p> : null}
            <div className="account-modal-body form-grid">
              <label>
                <span>{t("اسم الموظف", "Employee Name")}</span>
                <input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} required />
              </label>
              <label>
                <span>{t("البريد الإلكتروني", "Email")}</span>
                <input type="email" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} required />
              </label>
              <div className="split-fields">
                <label>
                  <span>{t("الدور", "Role")}</span>
                  <CustomSelect
                    value={form.role}
                    onChange={(value) => setForm((current) => {
                      // A supervisor with the default "conversations only"
                      // permission set can't see their own Customers/Employees
                      // tabs at all (permissions, not role, drive sidebar
                      // access - see lib/permissions.ts) - picking "مشرف" adds
                      // those two so the role isn't silently useless until
                      // someone remembers to tick the boxes by hand. Merges
                      // into whatever's already checked rather than replacing it.
                      const permissions = value === "مشرف"
                        ? Array.from(new Set([...current.permissions, "العملاء", "الموظفين"]))
                        : current.permissions;
                      return { ...current, role: value as Employee["role"], permissions };
                    })}
                    options={[
                      { value: "مالك الحساب", label: t("مالك الحساب", "Account Owner") },
                      { value: "مشرف", label: t("مشرف", "Supervisor") },
                      { value: "موظف دعم", label: t("موظف دعم", "Support Agent") }
                    ]}
                  />
                </label>
                <label>
                  <span>{t("الحالة", "Status")}</span>
                  <CustomSelect
                    value={form.status}
                    onChange={(value) => setForm((current) => ({ ...current, status: value as Employee["status"] }))}
                    options={[
                      { value: "متصل", label: t("متصل", "Online") },
                      { value: "مشغول", label: t("مشغول", "Busy") },
                      { value: "غير متصل", label: t("غير متصل", "Offline") }
                    ]}
                  />
                </label>
              </div>
              <div className="permissions-box">
                <div className="permissions-head">
                  <b>{t("الصلاحيات الإضافية", "Additional Permissions")}</b>
                  <button className="btn soft" type="button" onClick={toggleAllPermissions}>
                    {offeredPermissions.every((permission) => form.permissions.includes(permission)) ? t("إلغاء تحديد الكل", "Deselect All") : t("تحديد الكل", "Select All")}
                  </button>
                </div>
                <div className="checkbox-grid">
                  {offeredPermissions.map((permission) => (
                    <label key={permission} className="check-row">
                      <input
                        type="checkbox"
                        checked={form.permissions.includes(permission)}
                        onChange={() => togglePermission(permission)}
                      />
                      <span>{permission === "المواعيد" && access.activity === "clinic" ? t("المواعيد", "Appointments") : permission === "المواعيد" && access.activity === "realestate" ? t("العملاء المحتملون والزيارات", "Leads and visits") : permission === "المواعيد" && access.activity === "cars" ? t("طلبات العملاء", "Customer requests") : permissionLabel(permission, t)}</span>
                    </label>
                  ))}
                </div>
              </div>
              {error ? <p className="form-error">{error}</p> : null}
              {activationUrl ? (
                <a className="activation-link" href={activationUrl} target="_blank" rel="noreferrer">
                  {t("فتح رابط التفعيل", "Open Activation Link")}
                </a>
              ) : null}
            </div>
            <footer className="modal-foot">
              <button className="btn soft" type="button" onClick={() => setFormOpen(false)}>{t("إلغاء", "Cancel")}</button>
              <button className="btn primary" type="submit" disabled={saving}>{saving ? t("جاري الحفظ", "Saving...") : t("حفظ", "Save")}</button>
            </footer>
          </form>
        </div>
      ) : null}
    </section>
  );
}

function downloadCsv(fileName: string, header: Array<string | number>, rows: Array<Array<string | number>>) {
  const csv = [header, ...rows]
    .map((row) => row.map(sanitizeCsvCell).join(","))
    .join("\n");
  const blob = new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
