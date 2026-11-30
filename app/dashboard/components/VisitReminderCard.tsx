"use client";

import { useEffect, useState } from "react";
import CustomSelect from "../../components/CustomSelect";
import { useLanguage } from "../i18n";

type Reminder = { enabled: boolean; hoursBefore: number; templateName: string; message: string; notifyEmployee: boolean };
type ReminderState = { settings: Reminder; hours: number[]; templates: Array<{ name: string; message: string }> };

const field: React.CSSProperties = { width: "100%", minHeight: 42, padding: "0 12px", borderRadius: 10, border: "1px solid var(--line, #cfd9d6)", background: "var(--surface, #fff)", color: "inherit", font: "inherit" };
const card: React.CSSProperties = { border: "1px solid var(--line, #dfe7e5)", borderRadius: 14, background: "var(--surface, #fff)" };

/** The WhatsApp reminder before a booked visit; `clinic` only changes the words (a patient and a doctor instead of a customer and a project). */
export default function VisitReminderCard({ clinic = false }: { clinic?: boolean }) {
  const { t } = useLanguage();
  const [reminder, setReminder] = useState<ReminderState | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");

  useEffect(() => {
    let alive = true;
    void (async () => {
      const response = await fetch("/api/crm/visit-reminders", { cache: "no-store" }).catch(() => null);
      const body = (await response?.json().catch(() => null)) as { ok?: boolean; data?: ReminderState } | null;
      if (alive && body?.ok && body.data) {
        setReminder(body.data);
        setDraft(body.data.settings.message);
      }
    })();
    return () => { alive = false; };
  }, []);

  async function save(patch: Partial<Reminder>) {
    const previous = reminder;
    // Optimistic: the control moves at once and goes back if saving fails.
    setReminder((current) => (current ? { ...current, settings: { ...current.settings, ...patch } } : current));
    setNotice("");
    setError("");
    const response = await fetch("/api/crm/visit-reminders", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { settings: Reminder } } | null;
    if (!body?.ok || !body.data) {
      setReminder(previous);
      setError(body?.error || t("تعذر حفظ إعدادات التذكير", "Couldn't save the reminder settings"));
      return;
    }
    setReminder((current) => (current ? { ...current, settings: body.data!.settings } : current));
    setNotice(t("تم حفظ إعدادات التذكير", "Reminder settings saved"));
  }

  if (!reminder) return null;
  return (
    <section style={{ ...card, padding: "12px 14px", display: "grid", gap: 10 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 700, cursor: "pointer" }}>
        <input type="checkbox" checked={reminder.settings.enabled} onChange={(event) => void save({ enabled: event.target.checked })} style={{ width: 18, height: 18 }} />
        {clinic ? t("تذكير واتساب للمراجع قبل الموعد", "WhatsApp reminder to the patient before the appointment") : t("تذكير واتساب للعميل قبل الزيارة", "WhatsApp reminder to the customer before the visit")}
      </label>
      {reminder.settings.enabled ? (
        <div style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
            <div style={{ display: "grid", gap: 6, fontWeight: 700 }}>{clinic ? t("قبل الموعد بـ", "Send before the appointment by") : t("قبل الزيارة بـ", "Send before the visit by")}
              <CustomSelect ariaLabel={t("وقت التذكير", "Reminder time")} value={String(reminder.settings.hoursBefore)} onChange={(value) => void save({ hoursBefore: Number(value) })} options={reminder.hours.map((hours) => ({ value: String(hours), label: hours === 1 ? t("ساعة", "1 hour") : hours === 2 ? t("ساعتين", "2 hours") : t(`${hours} ساعة`, `${hours} hours`) }))} />
            </div>
            <div style={{ display: "grid", gap: 6, fontWeight: 700 }}>{t("قالب واتساب (للعميل خارج نافذة 24 ساعة)", "WhatsApp template (customer outside the 24h window)")}
              <CustomSelect ariaLabel={t("قالب التذكير", "Reminder template")} value={reminder.settings.templateName} onChange={(value) => void save({ templateName: value })} options={[{ value: "", label: t("بدون قالب", "No template") }, ...reminder.templates.map((template) => ({ value: template.name, label: template.name }))]} />
            </div>
          </div>
          <label style={{ display: "grid", gap: 6, fontWeight: 700 }}>{t("نص التذكير (اختياري)", "Reminder wording (optional)")}
            <textarea style={{ ...field, minHeight: 84, padding: 10, lineHeight: 1.7 }} maxLength={600} value={draft} onChange={(event) => setDraft(event.target.value)} onBlur={() => { if (draft !== reminder.settings.message) void save({ message: draft }); }} placeholder={clinic ? t("هلا {name} 🌷 تذكير بموعدك مع {doctor} {day} الساعة {time}.", "Hi {name} — a reminder of your appointment with {doctor} {day} at {time}.") : t("هلا {name} 🌷 تذكير بموعد زيارتك {project}{day} الساعة {time}.", "Hi {name} — a reminder of your visit {project}{day} at {time}.")} />
            <small style={{ fontWeight: 400, opacity: 0.7 }}>{clinic ? t("المتغيرات: {name} اسم المراجع، {day} اليوم، {time} الساعة، {doctor} الطبيب. إن تركته فارغًا يُستخدم النص الافتراضي.", "Variables: {name}, {day}, {time}, {doctor}. Leave empty for the default wording.") : t("المتغيرات: {name} اسم العميل، {day} اليوم، {time} الساعة، {project} المشروع. إن تركته فارغًا يُستخدم النص الافتراضي.", "Variables: {name}, {day}, {time}, {project}. Leave empty for the default wording.")}</small>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
            <input type="checkbox" checked={reminder.settings.notifyEmployee} onChange={(event) => void save({ notifyEmployee: event.target.checked })} style={{ width: 18, height: 18 }} />
            {t("نبّه الموظف المسؤول أيضًا (إشعار)", "Also notify the assigned employee (push)")}
          </label>
          <small style={{ opacity: 0.7, lineHeight: 1.7 }}>{clinic
            ? t("خلال 24 ساعة من آخر رسالة للمراجع يصله التذكير بأزرار «تأكيد الحضور» و«تغيير الموعد» و«إلغاء الموعد». بعدها يلزم قالب معتمد، وأضف له أزرار رد سريع بالأسماء نفسها. متغيرات القالب بالترتيب: {{1}} الاسم، {{2}} اليوم، {{3}} الساعة، {{4}} الطبيب.", "Within 24 hours of the patient's last message the reminder carries buttons to confirm, move or cancel. After that an approved template is required; give it quick-reply buttons with the same Arabic names. Template variables in order: {{1}} name, {{2}} day, {{3}} time, {{4}} doctor.")
            : t("إن كان العميل راسلكم خلال آخر 24 ساعة يصله التذكير كرسالة عادية، وإلا يلزم قالب معتمد وإلا لا يمكن الإرسال (ويصلك إشعار). متغيرات القالب بالترتيب: {{1}} الاسم، {{2}} اليوم، {{3}} الساعة، {{4}} المشروع.", "A customer who wrote in the last 24 hours gets a normal message; otherwise an approved template is required, or it cannot be sent (you are notified). Template variables in order: {{1}} name, {{2}} day, {{3}} time, {{4}} project.")}</small>
        </div>
      ) : null}
      {notice ? <p role="status" style={{ margin: 0 }}>{notice}</p> : null}
      {error ? <p role="alert" style={{ margin: 0, color: "#b42318" }}>{error}</p> : null}
    </section>
  );
}
