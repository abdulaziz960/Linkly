"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import type { CustomPage } from "../../../lib/custom-page-store";
import type { SiteLink } from "../../../lib/blog-links";
import { callAdminApi, jsonInit } from "../content-api";
import { formatNumber } from "../utils";
import { Badge, Button, EmptyState, Section } from "../ds/primitives";
import { Dialog, useConfirm } from "../ds/Dialog";
import { useToast } from "../ds/Toast";
import ActionMenu from "../ds/ActionMenu";
import Icon from "../ds/Icon";
import BodyTools from "../blog/BodyTools";

type Draft = Omit<CustomPage, "updatedAt">;

const emptyDraft = (): Draft => ({ id: "", slug: "", published: false, titleAr: "", descriptionAr: "", bodyAr: "", titleEn: "", descriptionEn: "", bodyEn: "" });
const SAVED = "تظهر التغييرات للزوار خلال نحو نصف دقيقة.";
const toDraft = (page: CustomPage): Draft => ({ id: page.id, slug: page.slug, published: page.published, titleAr: page.titleAr, descriptionAr: page.descriptionAr, bodyAr: page.bodyAr, titleEn: page.titleEn, descriptionEn: page.descriptionEn, bodyEn: page.bodyEn });

export default function PagesAdminView({ initialPages, siteLinks }: { initialPages: CustomPage[]; siteLinks: { ar: SiteLink[]; en: SiteLink[] } }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [pages, setPages] = useState<CustomPage[]>(initialPages);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const original = draft?.id ? pages.find((page) => page.id === draft.id) : undefined;

  async function reload() {
    const result = await callAdminApi<CustomPage[]>("/api/admin/pages");
    if (result.ok && result.data) setPages(result.data);
  }

  function open(next: Draft) {
    setDraft(next);
    setError("");
  }

  /** `published` comes from the button pressed: "save as draft" or "publish". */
  async function save(published: boolean) {
    if (!draft) return;
    setSaving(true);
    setError("");
    const { id, ...fields } = draft;
    const result = await callAdminApi<CustomPage>(id ? `/api/admin/pages/${id}` : "/api/admin/pages", jsonInit(id ? "PATCH" : "POST", { ...fields, published }));
    setSaving(false);
    if (!result.ok) return setError(result.error || "تعذر الحفظ");
    setDraft(null);
    toast("success", published ? "تم النشر" : "حُفظت مسودة", published ? SAVED : "لا يراها الزوار. افتحها من «عرض» لمعاينتها.");
    await reload();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void save(true);
  }

  async function togglePublished(page: CustomPage) {
    const result = await callAdminApi(`/api/admin/pages/${page.id}`, jsonInit("PATCH", { ...toDraft(page), published: !page.published }));
    if (!result.ok) return toast("error", "تعذر التحديث", result.error);
    toast("success", page.published ? "رجعت الصفحة مسودة" : "تم نشر الصفحة", SAVED);
    await reload();
  }

  async function remove(page: CustomPage) {
    const ok = await confirm({ title: `حذف صفحة «${page.titleAr}»؟`, description: "ستُحذف نهائيًا ويختفي رابطها من الموقع وخريطة الموقع.", confirmLabel: "حذف", tone: "danger" });
    if (!ok) return;
    const result = await callAdminApi(`/api/admin/pages/${page.id}`, { method: "DELETE" });
    if (!result.ok) return toast("error", "تعذر الحذف", result.error);
    toast("success", "تم حذف الصفحة");
    await reload();
  }

  const set = (patch: Partial<Draft>) => setDraft((current) => (current ? { ...current, ...patch } : current));

  return (
    <>
      <Section
        title={`الصفحات (${formatNumber(pages.length)})`}
        description="المسودة لا تظهر للزوار ولا في خريطة الموقع."
        actions={<Button variant="primary" icon="plus" onClick={() => open(emptyDraft())}>صفحة جديدة</Button>}
      >
        {pages.length === 0 ? (
          <EmptyState icon="scroll" title="لا توجد صفحات بعد" description="أنشئ أول صفحة لعرض أو إعلان برابط خاص." action={<Button variant="primary" icon="plus" onClick={() => open(emptyDraft())}>صفحة جديدة</Button>} />
        ) : (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th scope="col">الصفحة</th>
                  <th scope="col">الحالة</th>
                  <th scope="col">الإنجليزية</th>
                  <th scope="col"><span className="ds-sr-only">إجراءات</span></th>
                </tr>
              </thead>
              <tbody>
                {pages.map((page) => (
                  <tr key={page.id}>
                    <td data-cell="main">
                      <div className="ds-cell-stack"><strong>{page.titleAr}</strong><small><bdi dir="ltr">/p/{page.slug}</bdi></small></div>
                    </td>
                    <td data-label="الحالة"><Badge tone={page.published ? "success" : "neutral"} dot>{page.published ? "منشورة" : "مسودة"}</Badge></td>
                    <td data-label="الإنجليزية">{page.titleEn ? <Badge tone="info">متوفرة</Badge> : <small>غير متوفرة</small>}</td>
                    <td>
                      <div className="ds-cell-actions">
                        <Button variant="outline" onClick={() => open(toDraft(page))}>تعديل</Button>
                        <ActionMenu
                          label={`المزيد للصفحة ${page.titleAr}`}
                          items={[
                            { key: "view", label: page.published ? "عرض في الموقع" : "معاينة المسودة", icon: "external", href: `/p/${page.slug}` },
                            { key: "seo", label: "إعدادات SEO", icon: "chart", href: "/linkly-admin007/page-seo" },
                            { key: "toggle", label: page.published ? "إرجاعها مسودة" : "نشر", icon: page.published ? "x" : "check", onSelect: () => void togglePublished(page) },
                            { key: "delete", label: "حذف", icon: "trash", tone: "danger", onSelect: () => void remove(page) }
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Dialog
        open={Boolean(draft)}
        onClose={() => !saving && setDraft(null)}
        title={draft?.id ? "تعديل صفحة" : "صفحة جديدة"}
        size="lg"
        footer={<><Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>إلغاء</Button><Button variant="outline" onClick={() => void save(false)} disabled={saving}>حفظ كمسودة</Button><Button variant="primary" type="submit" form="custom-page-form" loading={saving}>نشر</Button></>}
      >
        {draft ? (
          <form id="custom-page-form" onSubmit={submit} style={{ display: "grid", gap: 14 }}>
            <label className="ds-field">رابط الصفحة<input data-autofocus className="ds-input" dir="ltr" value={draft.slug} onChange={(event) => set({ slug: event.target.value })} placeholder="ramadan-offer" maxLength={80} required /><small>يصير: <bdi dir="ltr">linklysa.io/p/{draft.slug || "..."}</bdi>{original?.published && original.slug !== draft.slug ? <> — الرابط القديم سيتوقف؛ أضف له تحويلًا من <Link href="/linkly-admin007/redirects">التحويلات</Link>.</> : null}</small></label>
            <label className="ds-field">العنوان (عربي) — العنوان الرئيسي H1<input className="ds-input" value={draft.titleAr} onChange={(event) => set({ titleAr: event.target.value })} maxLength={200} required /></label>
            <label className="ds-field">وصف مختصر (عربي) — يظهر تحت العنوان وفي نتائج البحث<textarea className="ds-textarea" rows={2} value={draft.descriptionAr} onChange={(event) => set({ descriptionAr: event.target.value })} maxLength={400} required /></label>
            <div className="ds-field">
              <label htmlFor="page-body-ar">المحتوى (عربي)</label>
              <BodyTools textareaId="page-body-ar" lang="ar" value={draft.bodyAr} onChange={(value) => set({ bodyAr: value })} links={siteLinks.ar} images />
              <textarea id="page-body-ar" className="ds-textarea" rows={14} value={draft.bodyAr} onChange={(event) => set({ bodyAr: event.target.value })} maxLength={20000} required />
              <small>لبداية قسم جديد ابدأ السطر بـ <code>## </code> ثم عنوان القسم (H2)، ولعنوان فرعي (H3) ابدأ السطر بـ <code>### </code>. الفقرات مفصولة بسطر فارغ. الرابط الداخلي والصورة يكتبهما الزران فوق المربع.</small>
            </div>
            <details className="admin-seo-box" open={Boolean(draft.titleEn || draft.bodyEn)}>
              <summary>النسخة الإنجليزية (اختيارية)</summary>
              <div className="admin-seo-grid">
                <label className="ds-field">Title (English)<input className="ds-input" dir="ltr" value={draft.titleEn} onChange={(event) => set({ titleEn: event.target.value })} maxLength={200} /></label>
                <label className="ds-field">Description (English)<textarea className="ds-textarea" dir="ltr" rows={2} value={draft.descriptionEn} onChange={(event) => set({ descriptionEn: event.target.value })} maxLength={400} /></label>
                <div className="ds-field">
                  <label htmlFor="page-body-en">Body (English) — ## starts a section, blank line between paragraphs</label>
                  <BodyTools textareaId="page-body-en" lang="en" value={draft.bodyEn} onChange={(value) => set({ bodyEn: value })} links={siteLinks.en} images />
                  <textarea id="page-body-en" className="ds-textarea" dir="ltr" rows={10} value={draft.bodyEn} onChange={(event) => set({ bodyEn: event.target.value })} maxLength={20000} />
                </div>
              </div>
            </details>
            {error ? <p className="ds-field-error" role="alert"><Icon name="alert" size={14} />{error}</p> : null}
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
