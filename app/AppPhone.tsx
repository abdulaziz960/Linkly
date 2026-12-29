"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import chat from "../public/assets/app-chat.webp";
import mark from "../public/assets/linkly-logo-inverse.svg";
import a from "./app-page.module.css";

const copy = {
  ar: {
    day: "الثلاثاء، 29 ديسمبر", now: "الآن", open: "افتح إشعار أحمد القحطاني", hint: "اضغط على الإشعار", lock: "اقفل الشاشة",
    chatAlt: "محادثة أحمد القحطاني في تطبيق لنكلي، وآخر رسالة منه: ممتاز. أقدر أضيف معه علبة تمر؟"
  },
  en: {
    day: "Tuesday, 29 December", now: "now", open: "Open the notification from Ahmed Al-Qahtani", hint: "Tap the notification", lock: "Lock the screen",
    chatAlt: "Ahmed Al-Qahtani's conversation in the Linkly app. His last message asks to add a box of dates to his order."
  }
} as const;

/** A locked phone with a customer's message on it. Tapping the notification opens that conversation, as in the app. */
export default function AppPhone({ lang }: { lang: "ar" | "en" }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const text = copy[lang];
  return (
    <div className={a.phoneWrap}>
      <div className={a.phone}>
        <Image className={a.chat} src={chat} alt={open ? text.chatAlt : ""} aria-hidden={!open} sizes="340px" priority />
        <div className={a.lock} data-open={open} inert={open}>
          <Image className={a.mark} src={mark} alt="" />
          <p className={a.clock}>09:25</p>
          <p className={a.day}>{text.day}</p>
          {/* The message is the app's own Arabic, on both language pages. */}
          <button type="button" className={a.note} aria-label={text.open} onClick={() => { setOpen(true); toggle.current?.focus({ preventScroll: true }); }}>
            <span className={a.app}>Linkly <time>{text.now}</time></span>
            <b lang="ar" dir="rtl">أحمد القحطاني</b>
            <span lang="ar" dir="rtl">ممتاز. أقدر أضيف معه علبة تمر؟</span>
          </button>
        </div>
      </div>
      <button ref={toggle} type="button" className={a.toggle} onClick={() => setOpen(!open)}>{open ? text.lock : text.hint}</button>
    </div>
  );
}
