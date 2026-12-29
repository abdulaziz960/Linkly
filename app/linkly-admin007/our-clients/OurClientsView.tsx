"use client";

import { FormEvent, useRef, useState } from "react";
import type { CustomerLogo } from "../../../lib/customer-logos";
import { callAdminApi, jsonInit } from "../content-api";
import { formatNumber } from "../utils";
import { Badge, Button, EmptyState, Section } from "../ds/primitives";
import { Dialog, useConfirm } from "../ds/Dialog";
import { useToast } from "../ds/Toast";
import ActionMenu from "../ds/ActionMenu";
import Icon from "../ds/Icon";
import "./our-clients.css";

type Draft = Pick<CustomerLogo, "id" | "name" | "image" | "dark" | "active">;
const emptyDraft: Draft = { id: "", name: "", image: "", dark: false, active: true };
const SAVED = "تظهر التغييرات للزوار خلال نحو نصف دقيقة.";

function LogoCard({ image, name, dark }: { image: string; name: string; dark: boolean }) {
  return (
    <div className="our-clients-logo" data-dark={dark || undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image} alt={name} />
    </div>
  );
}

export default function OurClientsView({ initialItems }: { initialItems: CustomerLogo[] }) {
  const confirm = useConfirm();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<CustomerLogo[]>(initialItems);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  async function reload() {
    const result = await callAdminApi<CustomerLogo[]>("/api/admin/customer-logos");
    if (result.ok && result.data) setItems(result.data);
  }

  function open(next: Draft) {
    setDraft(next);
    setError("");
  }

  async function upload(file: File) {
    setUploading(true);
    setError("");
    const form = new FormData();
    form.append("file", file);
    form.append("logo", "1");
    const result = await callAdminApi<{ url: string }>("/api/admin/media", { method: "POST", body: form });
    setUploading(false);
    if (!result.ok || !result.data) return setError(result.error || "تعذر رفع الشعار");
    const image = result.data.url;
    setDraft((current) => (current ? { ...current, image } : current));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    if (!draft.image) return setError("ارفع شعار العميل");
    setSaving(true);
    setError("");
    const { id, ...body } = draft;
    const result = await callAdminApi(id ? `/api/admin/customer-logos/${id}` : "/api/admin/customer-logos", jsonInit(id ? "PATCH" : "POST", body));
    setSaving(false);
    if (!result.ok) return setError(result.error || "تعذر الحفظ");
    setDraft(null);
    toast("success", "تم الحفظ", SAVED);
    await reload();
  }

  async function toggleActive(item: CustomerLogo) {
    const result = await callAdminApi(`/api/admin/customer-logos/${item.id}`, jsonInit("PATCH", { ...item, active: !item.active }));
    if (!result.ok) return toast("error", "تعذر التحديث", result.error);
    toast("success", item.active ? "تم إخفاء الشعار" : "تم إظهار الشعار", SAVED);
    await reload();
  }

  async function remove(item: CustomerLogo) {
    const ok = await confirm({ title: `حذف شعار «${item.name}»؟`, description: "سيُحذف من الموقع ولا يمكن التراجع.", confirmLabel: "حذف", tone: "danger" });
    if (!ok) return;
    const result = await callAdminApi(`/api/admin/customer-logos/${item.id}`, { method: "DELETE" });
    if (!result.ok) return toast("error", "تعذر الحذف", result.error);
    toast("success", "تم حذف الشعار");
    await reload();
  }

  async function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const previous = items;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    setItems(next);
    const result = await callAdminApi("/api/admin/customer-logos/reorder", jsonInit("POST", { ids: next.map((item) => item.id) }));
    if (!result.ok) {
      setItems(previous);
      toast("error", "تعذر حفظ الترتيب", result.error);
    }
  }

  const addButton = <Button variant="primary" icon="plus" onClick={() => open({ ...emptyDraft })}>إضافة عميل</Button>;

  return (
    <>
      <Section title={`الشعارات (${formatNumber(items.length)})`} description="الترتيب هنا هو ترتيب ظهورها في الموقع. لو ما فيه أي شعار ظاهر، يختفي القسم من الموقع." actions={items.length ? addButton : undefined}>
        {items.length === 0 ? (
          <EmptyState icon="users" title="لا توجد شعارات" description="أضف شعار أول عميل ليظهر القسم في الصفحة الرئيسية." action={addButton} />
        ) : (
          <ul className="our-clients-grid" role="list">
            {items.map((item, index) => (
              <li key={item.id} data-hidden={!item.active || undefined}>
                <LogoCard image={item.image} name={item.name} dark={item.dark} />
                <div className="our-clients-name"><strong>{item.name}</strong><Badge tone={item.active ? "success" : "neutral"} dot>{item.active ? "ظاهر" : "مخفي"}</Badge></div>
                <div className="our-clients-actions">
                  <Button variant="ghost" aria-label={`تقديم ${item.name}`} disabled={index === 0} onClick={() => void move(index, -1)}><span style={{ display: "inline-flex", transform: "rotate(-90deg)" }}><Icon name="chevronDown" size={16} /></span></Button>
                  <Button variant="ghost" aria-label={`تأخير ${item.name}`} disabled={index === items.length - 1} onClick={() => void move(index, 1)}><span style={{ display: "inline-flex", transform: "rotate(90deg)" }}><Icon name="chevronDown" size={16} /></span></Button>
                  <Button variant="outline" onClick={() => open({ id: item.id, name: item.name, image: item.image, dark: item.dark, active: item.active })}>تعديل</Button>
                  <ActionMenu
                    label={`المزيد لشعار ${item.name}`}
                    items={[
                      { key: "toggle", label: item.active ? "إخفاء" : "إظهار", icon: item.active ? "x" : "check", onSelect: () => void toggleActive(item) },
                      { key: "delete", label: "حذف", icon: "trash", tone: "danger", onSelect: () => void remove(item) }
                    ]}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Dialog
        open={Boolean(draft)}
        onClose={() => !saving && !uploading && setDraft(null)}
        title={draft?.id ? "تعديل عميل" : "إضافة عميل"}
        footer={<><Button variant="outline" onClick={() => setDraft(null)} disabled={saving || uploading}>إلغاء</Button><Button variant="primary" type="submit" form="our-clients-form" loading={saving} disabled={uploading}>حفظ</Button></>}
      >
        {draft ? (
          <form id="our-clients-form" onSubmit={submit} style={{ display: "grid", gap: 14 }}>
            <label className="ds-field">اسم العميل<input data-autofocus className="ds-input" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={80} required /></label>
            <div className="ds-field">
              الشعار
              {draft.image ? <LogoCard image={draft.image} name="معاينة الشعار" dark={draft.dark} /> : null}
              <Button variant="outline" loading={uploading} onClick={() => fileRef.current?.click()}>{draft.image ? "تغيير الشعار" : "رفع الشعار"}</Button>
              <input ref={fileRef} type="file" aria-label="ملف الشعار" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} />
              <small>الأفضل PNG بخلفية شفافة، لأن الشعار يظهر في الموقع بدون مربع حوله. الفراغ حول الشعار ينقص تلقائيًا.</small>
            </div>
            <label className="ds-check"><input type="checkbox" checked={draft.dark} onChange={(event) => setDraft({ ...draft, dark: event.target.checked })} />الشعار أبيض (نعرضه في الموقع بلون غامق عشان يبان)</label>
            <label className="ds-check"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} />ظاهر للزوار</label>
            {error ? <p className="ds-field-error" role="alert"><Icon name="alert" size={14} />{error}</p> : null}
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
