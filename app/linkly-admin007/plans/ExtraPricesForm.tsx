"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { ExtraPrices } from "../../../lib/extras-price-store";
import { adminRequest } from "../ds/forms";
import { Button, Section } from "../ds/primitives";
import { useToast } from "../ds/Toast";

/** The usual price of users and workspaces beyond a plan. One client's own price is set in that client's file. */
export default function ExtraPricesForm({ prices }: { prices: ExtraPrices }) {
  const toast = useToast();
  const router = useRouter();
  const [user, setUser] = useState(String(prices.user));
  const [workspace, setWorkspace] = useState(String(prices.workspace));
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    const result = await adminRequest("/api/admin/extra-prices", { method: "PUT", body: { user: Number(user), workspace: Number(workspace) } });
    setSaving(false);
    if (!result.ok) return toast("error", "تعذر الحفظ", result.error);
    toast("success", "تم حفظ أسعار الإضافات", "تظهر الآن في الموقع. العملاء الذين لهم سعر محفوظ لا يتغير سعرهم.");
    router.refresh();
  }

  return (
    <Section
      title="أسعار الإضافات"
      description="السعر الشهري قبل الضريبة لأي زيادة فوق الباقة. يظهر في الموقع وصفحة اشتراك العميل، وتقدر تحدد سعرًا مختلفًا لأي عميل من ملفه."
      actions={<Button variant="primary" type="submit" form="extra-prices-form" loading={saving}>حفظ الأسعار</Button>}
    >
      <form id="extra-prices-form" className="ds-card ds-card-pad" onSubmit={save} style={{ display: "grid", gap: 16 }}>
        <div className="ds-num-row">
          <label className="ds-field" htmlFor="price-user">المستخدم الإضافي (ريال)</label>
          <input id="price-user" className="ds-input" type="number" min={1} max={10000} step={1} required inputMode="numeric" value={user} onChange={(event) => setUser(event.target.value)} />
        </div>
        <div className="ds-num-row">
          <label className="ds-field" htmlFor="price-workspace">مساحة العمل الإضافية (ريال)</label>
          <input id="price-workspace" className="ds-input" type="number" min={1} max={10000} step={1} required inputMode="numeric" value={workspace} onChange={(event) => setWorkspace(event.target.value)} />
        </div>
      </form>
    </Section>
  );
}
