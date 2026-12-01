"use client";

import { useState, type FormEvent } from "react";
import { meetingDateLabel, meetingTimeLabel, type DaySlots } from "../../lib/meeting-schedule";
import MeetingCalendar from "./MeetingCalendar";
import s from "./meeting.module.css";

type Lang = "ar" | "en";

const copy = {
  ar: { day: "اختر اليوم", time: "اختر الوقت (بتوقيت الرياض)", name: "الاسم", email: "البريد الإلكتروني", phone: "رقم الجوال", company: "اسم الشركة (اختياري)", note: "وش تحب نناقش؟ (اختياري)", website: "الموقع الإلكتروني", submit: "احجز الموعد", sending: "جاري الحجز...", choose: "اختر اليوم والوقت", failed: "تعذر الحجز. حاول مرة أخرى.", doneTitle: "تم حجز موعدك", doneEmail: "أرسلنا رابط الاجتماع إلى بريدك الإلكتروني.", doneNoEmail: "سجّلنا موعدك، وتعذر إرسال البريد. احفظ رابط الاجتماع:", doneLater: "سجّلنا موعدك، وسنرسل لك رابط الاجتماع على بريدك قبل الموعد.", join: "رابط الاجتماع", none: "لا توجد مواعيد متاحة حاليًا.", contact: "تواصل معنا" },
  en: { day: "Choose a day", time: "Choose a time (Riyadh time)", name: "Name", email: "Email", phone: "Phone number", company: "Company (optional)", note: "What would you like to discuss? (optional)", website: "Website", submit: "Book the meeting", sending: "Booking...", choose: "Choose a day and a time", failed: "Could not book. Please try again.", doneTitle: "Your meeting is booked", doneEmail: "We sent the meeting link to your email.", doneNoEmail: "Your meeting is recorded but the email could not be sent. Keep this meeting link:", doneLater: "Your meeting is recorded. We will email you the meeting link before the meeting.", join: "Meeting link", none: "No meeting times are open right now.", contact: "Contact us" }
} as const;

export default function MeetingForm({ initialDays, lang }: { initialDays: DaySlots[]; lang: Lang }) {
  const text = copy[lang];
  const [days, setDays] = useState(initialDays);
  const [date, setDate] = useState(initialDays[0]?.date ?? "");
  const [time, setTime] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ date: string; time: string; emailed: boolean; hasLink: boolean; link: string } | null>(null);
  const times = days.find((day) => day.date === date)?.times ?? [];

  async function refresh() {
    const payload = await fetch("/api/meetings", { cache: "no-store" }).then((response) => response.json()).catch(() => null) as { data?: { days?: DaySlots[] } } | null;
    const next = payload?.data?.days;
    if (!next) return;
    setDays(next);
    setDate((current) => (next.some((day) => day.date === current) ? current : next[0]?.date ?? ""));
    setTime("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!date || !time) return setError(text.choose);
    const form = new FormData(event.currentTarget);
    setSending(true);
    setError("");
    const response = await fetch("/api/meetings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, time, lang, name: form.get("name"), email: form.get("email"), phone: form.get("phone"), company: form.get("company"), note: form.get("note"), website: form.get("website") }) }).catch(() => null);
    const payload = await response?.json().catch(() => null) as { ok?: boolean; error?: string; data?: { emailed?: boolean; hasLink?: boolean; link?: string } } | null;
    setSending(false);
    if (!response?.ok) {
      setError(payload?.error || text.failed);
      if (response?.status === 409) await refresh();
      return;
    }
    setDone({ date, time, emailed: Boolean(payload?.data?.emailed), hasLink: Boolean(payload?.data?.hasLink), link: payload?.data?.link ?? "" });
  }

  if (done) {
    return (
      <div className={s.done} role="status">
        <h2>{text.doneTitle}</h2>
        <p><b>{meetingDateLabel(done.date, lang)} · {meetingTimeLabel(done.time, lang)}</b></p>
        <p>{!done.hasLink ? text.doneLater : done.emailed ? text.doneEmail : text.doneNoEmail}</p>
        {done.hasLink && !done.emailed && done.link ? <p><a href={done.link} target="_blank" rel="noopener noreferrer">{text.join}</a></p> : null}
      </div>
    );
  }

  if (!days.length) {
    return (
      <div className={s.done} role="status">
        <p>{text.none}</p>
        <p><a href={lang === "en" ? "/en/contact" : "/contact"}>{text.contact}</a></p>
      </div>
    );
  }

  return (
    <form className="journey-form" onSubmit={submit}>
      <div className={s.picker}>
        <p className={s.legend} aria-hidden="true">{text.day}</p>
        <MeetingCalendar dates={days.map((day) => day.date)} selected={date} lang={lang} onSelect={(next) => { setDate(next); setTime(""); }} />
      </div>
      <fieldset className={s.picker}>
        <legend>{text.time}</legend>
        <p className={s.chosen}>{date ? meetingDateLabel(date, lang) : ""}</p>
        <div className={s.times}>
          {times.map((item) => <button key={item} type="button" aria-pressed={item === time} onClick={() => { setTime(item); setError(""); }}>{meetingTimeLabel(item, lang)}</button>)}
        </div>
      </fieldset>
      <label>{text.name}<input name="name" required minLength={2} maxLength={80} autoComplete="name" /></label>
      <label>{text.email}<input name="email" type="email" required maxLength={254} autoComplete="email" dir="ltr" /></label>
      <label>{text.phone}<input name="phone" type="tel" required maxLength={30} autoComplete="tel" inputMode="tel" dir="ltr" placeholder="05xxxxxxxx" /></label>
      <label>{text.company}<input name="company" maxLength={120} autoComplete="organization" /></label>
      <label>{text.note}<textarea name="note" maxLength={600} rows={3} className={s.note} /></label>
      <label className="signup-honeypot" aria-hidden="true">{text.website}<input name="website" tabIndex={-1} autoComplete="off" /></label>
      {error ? <p className="journey-error" role="alert">{error}</p> : null}
      <button className="journey-submit" disabled={sending}>{sending ? text.sending : text.submit}</button>
    </form>
  );
}
