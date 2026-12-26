"use client";

import { useState } from "react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { pipelineStages } from "../types";
import { useLanguage } from "../i18n";
import { stageDisplayLabel } from "../stage-labels";

/** One stage of the list, moved by its handle (mouse, finger, or keyboard: space, arrows, space). */
function StageRow({ stage, label, disabled, children }: { stage: string; label: string; disabled: boolean; children: React.ReactNode }) {
  const { t } = useLanguage();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: stage, disabled });
  return (
    <li
      ref={setNodeRef}
      style={{ display: "flex", alignItems: "center", gap: 10, paddingBlock: 4, paddingInline: "4px 12px", border: `1px solid ${isDragging ? "#178a82" : "var(--line, #dfe7e5)"}`, borderRadius: 10, background: "var(--surface, #fff)", position: "relative", zIndex: isDragging ? 1 : 0, boxShadow: isDragging ? "0 6px 18px rgba(0, 0, 0, 0.16)" : "none", transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined, transition }}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-roledescription={undefined}
        aria-label={t(`تغيير ترتيب ${label}`, `Move ${label}`)}
        title={t("اسحب لتغيير الترتيب", "Drag to change the order")}
        style={{ display: "grid", placeItems: "center", flex: "0 0 auto", width: 40, height: 40, padding: 0, border: 0, borderRadius: 8, background: "transparent", color: "inherit", opacity: 0.6, cursor: isDragging ? "grabbing" : "grab", touchAction: "none" }}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.7" /><circle cx="15" cy="6" r="1.7" /><circle cx="9" cy="12" r="1.7" /><circle cx="15" cy="12" r="1.7" /><circle cx="9" cy="18" r="1.7" /><circle cx="15" cy="18" r="1.7" /></svg>
      </button>
      <b style={{ flex: 1, minWidth: 0 }}>{label}</b>
      {children}
    </li>
  );
}

/**
 * Add, remove or reorder the workspace's pipeline stages. A custom stage appears on the leads board,
 * in the conversation panel and in the Meta / TikTok / Snapchat event mapping, so a milestone
 * of the client's ("حضر الاجتماع") can be sent to the ad platforms as an event.
 */
export default function StageManager({ stages, onChange, onClose }: { stages: string[]; onChange: (stages: string[]) => void; onClose: () => void }) {
  const { t, language } = useLanguage();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const builtIn = new Set<string>(pipelineStages);
  const lang = language === "en" ? "en" : "ar";

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  async function reorder({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = stages.indexOf(String(active.id));
    const to = stages.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const previous = stages;
    const next = arrayMove(stages, from, to);
    setBusy(true);
    setError("");
    setNotice("");
    onChange(next); // Shown at once; put back if it could not be saved.
    const response = await fetch("/api/pipeline/stages", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order: next }) }).catch(() => null);
    const payload = (await response?.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { stages?: string[] } } | null;
    setBusy(false);
    if (!payload?.ok || !payload.data?.stages) {
      onChange(previous);
      setError(payload?.error || t("تعذر حفظ الترتيب", "Couldn't save the order"));
      return;
    }
    onChange(payload.data.stages);
  }

  async function call(method: "POST" | "DELETE", stage: string) {
    setBusy(true);
    setError("");
    setNotice("");
    const response = await fetch("/api/pipeline/stages", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: stage }) }).catch(() => null);
    const payload = (await response?.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { stages?: string[]; moved?: number } } | null;
    setBusy(false);
    if (!payload?.ok || !payload.data?.stages) {
      setError(payload?.error || t("تعذر حفظ التغيير", "Couldn't save the change"));
      return;
    }
    onChange(payload.data.stages);
    if (method === "POST") setName("");
    if (method === "DELETE" && payload.data.moved) setNotice(t(`نُقل ${payload.data.moved} عميل إلى مرحلة «جديد».`, `${payload.data.moved} lead(s) moved to “New”.`));
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="account-modal form-modal" role="dialog" aria-modal="true" aria-label={t("إدارة المراحل", "Manage stages")} onClick={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <button className="icon-btn icon-btn-close" type="button" aria-label={t("إغلاق", "Close")} onClick={onClose}>×</button>
          <h2>{t("إدارة المراحل", "Manage stages")}</h2>
        </header>
        <div className="account-modal-body" style={{ gridAutoRows: "max-content", alignContent: "start" }}>
          <p style={{ margin: 0, lineHeight: 1.8, opacity: 0.8 }}>
            {t("أضف مراحل خاصة بعملك (مثل «حضر الاجتماع» أو «دفع العربون»). تظهر في لوحة العملاء، وتستطيع ربط كل مرحلة بحدث في ميتا وتيك توك وسناب شات من إعدادات الربط ← ربط الأحداث. ولتغيير الترتيب، اسحب المرحلة من النقاط التي بجانب اسمها.", "Add stages of your own (e.g. “Attended the meeting”). They show on the leads board, and each can be mapped to an event in Meta, TikTok and Snapchat under Integrations → Event feedback. To change the order, drag a stage by the dots next to its name.")}
          </p>
          <DndContext id="stage-order" sensors={sensors} collisionDetection={closestCenter} onDragEnd={(event) => void reorder(event)}>
          <SortableContext items={stages} strategy={verticalListSortingStrategy}>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
            {stages.map((stage) => (
              <StageRow key={stage} stage={stage} label={stageDisplayLabel(stage, lang)} disabled={busy}>
                {builtIn.has(stage) ? (
                  <span style={{ fontSize: 12, opacity: 0.6 }}>{t("أساسية", "Built-in")}</span>
                ) : (
                  <button type="button" className="btn" disabled={busy} onClick={() => void call("DELETE", stage)} aria-label={t(`حذف ${stage}`, `Delete ${stage}`)}>{t("حذف", "Delete")}</button>
                )}
              </StageRow>
            ))}
          </ul>
          </SortableContext>
          </DndContext>
          <form
            style={{ display: "flex", gap: 8 }}
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim()) void call("POST", name);
            }}
          >
            <input style={{ flex: 1, minHeight: 42, padding: "0 12px", borderRadius: 10, border: "1px solid var(--line, #cfd9d6)", font: "inherit" }} aria-label={t("اسم المرحلة الجديدة", "New stage name")} value={name} maxLength={30} onChange={(event) => setName(event.target.value)} placeholder={t("اسم المرحلة الجديدة", "New stage name")} />
            <button type="submit" className="btn primary" disabled={busy || !name.trim()}>{t("إضافة", "Add")}</button>
          </form>
          {error ? <p role="alert" style={{ margin: 0, color: "#b42318" }}>{error}</p> : null}
          {notice ? <p role="status" style={{ margin: 0 }}>{notice}</p> : null}
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn primary" onClick={onClose}>{t("تم", "Done")}</button>
        </footer>
      </div>
    </div>
  );
}
