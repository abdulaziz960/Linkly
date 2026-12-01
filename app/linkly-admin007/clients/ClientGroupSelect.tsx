"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { adminRequest } from "../ds/forms";
import { useToast } from "../ds/Toast";
import { CLIENT_GROUPS, CLIENT_GROUP_LABELS, NO_CLIENT_GROUP_LABEL, type ClientGroup } from "../../../lib/client-groups";

/**
 * The client's classification, saved as soon as it is picked. Used in each row of the clients table and on the
 * profile page (which passes a prefix, as no column heading names it there). Give it a key that includes the saved
 * group so a change made elsewhere on the page (bulk classification) shows.
 */
export default function ClientGroupSelect({ tenantId, group, label, prefix = "", compact = false }: { tenantId: string; group: ClientGroup | ""; label: string; prefix?: string; compact?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(group);
  const [saving, setSaving] = useState(false);

  async function save(next: ClientGroup | "") {
    const previous = value;
    setValue(next);
    setSaving(true);
    const result = await adminRequest("/api/admin/clients/groups", { method: "POST", body: { tenantIds: [tenantId], group: next || null } });
    setSaving(false);
    if (!result.ok) {
      setValue(previous);
      toast("error", "تعذر تغيير التصنيف", result.error);
      return;
    }
    toast("success", next ? `التصنيف: ${CLIENT_GROUP_LABELS[next]}` : "أزيل التصنيف");
    router.refresh();
  }

  return (
    <select className={compact ? "ds-select ds-select-cell" : "ds-select"} style={compact ? undefined : { width: "auto" }} aria-label={label} value={value} disabled={saving} onChange={(event) => save(event.target.value as ClientGroup | "")}>
      <option value="">{prefix}{NO_CLIENT_GROUP_LABEL}</option>
      {CLIENT_GROUPS.map((item) => <option key={item} value={item}>{prefix}{CLIENT_GROUP_LABELS[item]}</option>)}
    </select>
  );
}
