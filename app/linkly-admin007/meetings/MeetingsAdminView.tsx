"use client";

import { useState, type FormEvent } from "react";
import { adminRequest } from "../ds/forms";
import { useConfirm } from "../ds/Dialog";
import { useToast } from "../ds/Toast";
import { Badge, Button, EmptyState, LinkButton, Section, Segmented, Switch, type Tone } from "../ds/primitives";
import { WEEKDAY_NAMES, meetingDateLabel, meetingTimeLabel, type MeetingSettings } from "../../../lib/meeting-schedule";
import type { Meeting, MeetingStatus } from "../../../lib/meeting-store";

const STATUS: Record<MeetingStatus, { label: string; tone: Tone }> = { booked: { label: "محجوز", tone: "info" }, done: { label: "تم", tone: "success" }, cancelled: { label: "ملغي", tone: "danger" } };

type Google = { available: boolean; connected: boolean; email: string; needsReconnect: boolean };
/** What came back from Google's permission screen. */
const GOOGLE_RESULTS: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "تم ربط حساب Google. تقدر الآن تفتح الحجز." },
  failed: { ok: false, text: "لم يكتمل ربط Google. حاول مرة أخرى." },
  "no-permission": { ok: false, text: "لم تُمنح صلاحية التقويم. أعد الربط ووافق على صلاحية إدارة أحداث التقويم." },
  forbidden: { ok: false, text: "ربط الحساب متاح لمن يملك صلاحية «الفريق والتدقيق»." },
  unavailable: { ok: false, text: "ربط Google غير مفعّل على الخادم." }
};

export default function MeetingsAdminView({ initialSettings, initialMeetings, initialGoogle, googleResult, today }: { initialSettings: MeetingSettings; initialMeetings: Meeting[]; initialGoogle: Google; googleResult: string; today: string }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [settings, setSettings] = useState(initialSettings);
  const [meetings, setMeetings] = useState(initialMeetings);
  const [google, setGoogle] = useState(initialGoogle);
  const [view, setView] = useState<"upcoming" | "past">("upcoming");
  const [newTime, setNewTime] = useState("");
  const [closedDate, setClosedDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(JSON.stringify(initialSettings));
  const dirty = saved !== JSON.stringify(settings);

  const upcoming = meetings.filter((meeting) => meeting.date >= today && meeting.status === "booked");
  const others = meetings.filter((meeting) => !(meeting.date >= today && meeting.status === "booked")).reverse();
  const shown = view === "upcoming" ? upcoming : others;
  const change = (next: Partial<MeetingSettings>) => setSettings((current) => ({ ...current, ...next }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const result = await adminRequest<{ settings: MeetingSettings }>("/api/admin/meetings", { method: "PUT", body: settings });
    setSaving(false);
    if (!result.ok) return setError(result.error);
    setSettings(result.data.settings);
    setSaved(JSON.stringify(result.data.settings));
    toast("success", "تم حفظ الإعدادات", result.data.settings.enabled ? "الحجز مفتوح للزوار" : "الحجز متوقف");
  }

  async function disconnect() {
    if (!(await confirm({ title: "فصل حساب Google؟", description: "يتوقف الحجز للزوار لين تربط حسابًا. المواعيد المحجوزة وروابطها تبقى كما هي.", confirmLabel: "فصل الحساب", tone: "danger" }))) return;
    const result = await adminRequest<{ google: Google; settings: MeetingSettings }>("/api/admin/meetings/google", { method: "DELETE" });
    if (!result.ok) return toast("error", "تعذر فصل الحساب", result.error);
    setGoogle(result.data.google);
    setSettings(result.data.settings);
    setSaved(JSON.stringify(result.data.settings));
    toast("success", "تم فصل الحساب");
  }

  async function sendLink(meeting: Meeting) {
    setBusyId(meeting.id);
    const result = await adminRequest<{ meeting: Meeting; emailed: boolean }>("/api/admin/meetings/link", { method: "POST", body: { id: meeting.id } });
    setBusyId("");
    if (!result.ok) return toast("error", "تعذر إنشاء الرابط", result.error);
    setMeetings((current) => current.map((item) => (item.id === meeting.id ? result.data.meeting : item)));
    toast(result.data.emailed ? "success" : "error", result.data.emailed ? "أُرسل الرابط للعميل" : "أُنشئ الرابط وتعذر إرسال البريد، أرسله للعميل بنفسك");
  }

  async function setStatus(meeting: Meeting, status: MeetingStatus) {
    if (status === "cancelled" && !(await confirm({ title: `إلغاء موعد «${meeting.name}»؟`, description: "سيصل العميل بريد بإلغاء الموعد، ويصير الوقت متاحًا لغيره.", confirmLabel: "إلغاء الموعد", tone: "danger" }))) return;
    setBusyId(meeting.id);
    const result = await adminRequest<{ meeting: Meeting; emailed: boolean }>("/api/admin/meetings", { method: "PATCH", body: { id: meeting.id, status } });
    setBusyId("");
    if (!result.ok) return toast("error", "تعذر تغيير الموعد", result.error);
    setMeetings((current) => current.map((item) => (item.id === meeting.id ? result.data.meeting : item)));
    toast("success", status === "cancelled" ? "أُلغي الموعد" : "تم تحديث الموعد", status === "cancelled" ? (result.data.emailed ? "أُرسل بريد للعميل" : "تعذر إرسال البريد، تواصل مع العميل") : undefined);
  }

  return (
    <>
      <Section title={`المواعيد القادمة (${upcoming.length})`} description="بتوقيت الرياض." actions={<LinkButton href="/meeting" variant="outline" icon="external">صفحة الحجز</LinkButton>}>
        <div className="ds-toolbar">
          <Segmented label="عرض المواعيد" value={view} onChange={setView} options={[{ value: "upcoming", label: `القادمة (${upcoming.length})` }, { value: "past", label: `السابقة والملغاة (${others.length})` }]} />
        </div>
        {!shown.length ? (
          <EmptyState icon="calendar" title={view === "upcoming" ? "لا توجد مواعيد قادمة" : "لا توجد مواعيد سابقة"} description={settings.enabled ? "ستظهر هنا المواعيد عند حجزها." : "الحجز متوقف. فعّله من الإعدادات بالأسفل."} />
        ) : (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead><tr><th scope="col">الموعد</th><th scope="col">الاسم</th><th scope="col">التواصل</th><th scope="col">ملاحظة</th><th scope="col">الحالة</th><th scope="col"><span className="ds-sr-only">إجراءات</span></th></tr></thead>
              <tbody>
                {shown.map((meeting) => (
                  <tr key={meeting.id}>
                    <td data-label="الموعد"><div className="ds-cell-stack"><strong>{meetingTimeLabel(meeting.time, "ar")}</strong><small>{meetingDateLabel(meeting.date, "ar")}</small></div></td>
                    <td data-label="الاسم"><div className="ds-cell-stack"><strong>{meeting.name}</strong><small>{meeting.company || "—"}</small></div></td>
                    <td data-label="التواصل"><div className="ds-cell-stack"><a href={`tel:${meeting.phone}`} dir="ltr">{meeting.phone}</a><a href={`mailto:${meeting.email}`} dir="ltr">{meeting.email}</a></div></td>
                    <td data-label="ملاحظة" style={{ maxWidth: 260, overflowWrap: "anywhere" }}>{meeting.note || "—"}</td>
                    <td data-label="الحالة"><Badge tone={STATUS[meeting.status].tone}>{STATUS[meeting.status].label}</Badge></td>
                    <td>
                      <div className="ds-cell-actions">
                        {meeting.status === "booked" ? (
                          <>
                            {meeting.link
                              ? <a className="ds-btn" data-variant="primary" href={meeting.link} target="_blank" rel="noopener noreferrer">دخول</a>
                              : <Button variant="primary" disabled={busyId === meeting.id} onClick={() => sendLink(meeting)}>إنشاء الرابط وإرساله</Button>}
                            <Button variant="outline" disabled={busyId === meeting.id} onClick={() => setStatus(meeting, "done")}>تم</Button>
                            <Button variant="danger" disabled={busyId === meeting.id} onClick={() => setStatus(meeting, "cancelled")}>إلغاء</Button>
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="حساب Google" description="يُنشأ لكل حجز رابط Google Meet خاص به، ويظهر الموعد في تقويم هذا الحساب.">
        <div className="ds-card ds-card-pad" style={{ display: "grid", gap: 10, justifyItems: "start" }}>
          {googleResult && GOOGLE_RESULTS[googleResult] ? <p role="status" className={GOOGLE_RESULTS[googleResult].ok ? undefined : "ds-field-error"} style={{ margin: 0 }}>{GOOGLE_RESULTS[googleResult].text}</p> : null}
          {google.connected ? (
            <>
              <p style={{ margin: 0 }}><Badge tone="success">مربوط</Badge> <bdi dir="ltr">{google.email}</bdi></p>
              <Button variant="outline" onClick={disconnect}>فصل الحساب</Button>
            </>
          ) : (
            <>
              <p style={{ margin: 0 }}>{google.needsReconnect ? "انتهت صلاحية الربط. أعد ربط الحساب حتى تُنشأ الروابط." : google.available ? "لا يوجد حساب مربوط. الحجز لا يُفتح قبل الربط." : "ربط Google غير مفعّل على الخادم."}</p>
              {google.available ? <a className="ds-btn" data-variant="primary" href="/api/admin/meetings/google/connect">ربط حساب Google</a> : null}
            </>
          )}
        </div>
      </Section>

      <Section title="إعدادات الحجز" description="تحدد ما يظهر للزوار في صفحة الحجز.">
        <form className="ds-card ds-card-pad" onSubmit={save} style={{ display: "grid", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Switch checked={settings.enabled} onChange={(enabled) => change({ enabled })} label="فتح الحجز للزوار" />
            <span>{settings.enabled ? "الحجز مفتوح للزوار" : "الحجز متوقف"}</span>
          </div>
          <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
            <label className="ds-field">مدة الاجتماع (دقيقة)<input className="ds-input" type="number" min={15} max={180} step={5} required value={settings.durationMinutes || ""} onChange={(event) => change({ durationMinutes: Number(event.target.value) })} /></label>
            <label className="ds-field">كم موعدًا تستقبل في اليوم<input className="ds-input" type="number" min={1} max={48} required value={settings.perDay || ""} onChange={(event) => change({ perDay: Number(event.target.value) })} /></label>
            <label className="ds-field">الحجز متاح لكم يوم قادم<input className="ds-input" type="number" min={1} max={90} required value={settings.daysAhead || ""} onChange={(event) => change({ daysAhead: Number(event.target.value) })} /></label>
            <label className="ds-field">أقل مهلة قبل الموعد (ساعة)<input className="ds-input" type="number" min={0} max={168} required value={settings.noticeHours} onChange={(event) => change({ noticeHours: Number(event.target.value) })} /></label>
          </div>
          <div className="ds-field">
            <span>أيام العمل</span>
            <div className="ds-chip-row">
              {WEEKDAY_NAMES.ar.map((name, day) => (
                <button key={name} type="button" className="ds-chip" aria-pressed={settings.weekdays.includes(day)} onClick={() => change({ weekdays: settings.weekdays.includes(day) ? settings.weekdays.filter((item) => item !== day) : [...settings.weekdays, day].sort() })}>{name}</button>
              ))}
            </div>
          </div>
          <div className="ds-field">
            <span>أوقات المواعيد</span>
            <div className="ds-chip-row">
              {settings.times.map((time) => <button key={time} type="button" className="ds-chip" aria-label={`حذف الوقت ${meetingTimeLabel(time, "ar")}`} onClick={() => change({ times: settings.times.filter((item) => item !== time) })}>{meetingTimeLabel(time, "ar")} ×</button>)}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="ds-input" style={{ width: 160 }} type="time" aria-label="وقت جديد" value={newTime} onChange={(event) => setNewTime(event.target.value)} />
              <Button type="button" variant="outline" icon="plus" disabled={!newTime || settings.times.includes(newTime)} onClick={() => { change({ times: [...settings.times, newTime].sort() }); setNewTime(""); }}>إضافة وقت</Button>
            </div>
          </div>
          <div className="ds-field">
            <span>أيام إجازة (لا حجز فيها)</span>
            {settings.closedDates.length ? <div className="ds-chip-row">{settings.closedDates.map((date) => <button key={date} type="button" className="ds-chip" aria-label={`حذف الإجازة ${date}`} onClick={() => change({ closedDates: settings.closedDates.filter((item) => item !== date) })}>{meetingDateLabel(date, "ar")} ×</button>)}</div> : null}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="ds-input" style={{ width: 190 }} type="date" min={today} aria-label="يوم إجازة" value={closedDate} onChange={(event) => setClosedDate(event.target.value)} />
              <Button type="button" variant="outline" icon="plus" disabled={!closedDate || settings.closedDates.includes(closedDate)} onClick={() => { change({ closedDates: [...settings.closedDates, closedDate].sort() }); setClosedDate(""); }}>إضافة إجازة</Button>
            </div>
          </div>
          {error ? <p className="ds-field-error" role="alert">{error}</p> : null}
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <Button variant="primary" type="submit" loading={saving}>حفظ الإعدادات</Button>
            {dirty ? <small>لديك تغييرات لم تُحفظ.</small> : null}
          </div>
        </form>
      </Section>
    </>
  );
}
