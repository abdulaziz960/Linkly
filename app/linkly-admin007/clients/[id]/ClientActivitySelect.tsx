"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { adminRequest } from "../../ds/forms";
import { useConfirm } from "../../ds/Dialog";
import { useToast } from "../../ds/Toast";
import { ACTIVITY_LABELS, BUSINESS_ACTIVITIES, type BusinessActivity } from "../../../../lib/business-activity";

/** The client's kind of business. Changing it changes what the client sees and may add, so it asks first. */
export default function ClientActivitySelect({ tenantId, activity }: { tenantId: string; activity: BusinessActivity | "" }) {
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [value, setValue] = useState(activity);
  const [saving, setSaving] = useState(false);

  async function save(next: BusinessActivity | "") {
    const label = next ? ACTIVITY_LABELS[next].ar : "بدون نشاط";
    const ok = await confirm({
      title: `تغيير النشاط إلى «${label}»؟`,
      description: next
        ? "ستتغير الأقسام التي تظهر للعميل وحدود باقته بحسب هذا النشاط. لا يُحذف أي شيء مما أضافه."
        : "ترجع لوحة العميل وحدوده إلى باقته كما هي، بدون أي تخصيص للنشاط.",
      confirmLabel: "تغيير النشاط"
    });
    if (!ok) return;
    const previous = value;
    setValue(next);
    setSaving(true);
    const result = await adminRequest("/api/admin/clients/activity", { method: "POST", body: { tenantId, activity: next || null } });
    setSaving(false);
    if (!result.ok) {
      setValue(previous);
      toast("error", "تعذر تغيير النشاط", result.error);
      return;
    }
    toast("success", `النشاط: ${label}`);
    router.refresh();
  }

  return (
    <select className="ds-select" style={{ width: "auto" }} aria-label="نشاط العميل" value={value} disabled={saving} onChange={(event) => save(event.target.value as BusinessActivity | "")}>
      <option value="">النشاط: غير محدد</option>
      {BUSINESS_ACTIVITIES.map((item) => <option key={item} value={item}>النشاط: {ACTIVITY_LABELS[item].ar}</option>)}
    </select>
  );
}
