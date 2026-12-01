import LandingNav from "./LandingNav";
import SiteFooter from "./SiteFooter";
import HtmlLangSync from "./HtmlLangSync";
import MeetingForm from "./meeting/MeetingForm";
import { openMeetingDays } from "../lib/meeting-store";
import shell from "./page.module.css";
import "./signup/signup.css";

type Lang = "ar" | "en";

const copy = {
  ar: { kicker: "اجتماع تعريفي", h1: "احجز موعد اجتماع مع فريق لنكلي", intro: "اختر اليوم والوقت المناسب لك، ونعرّفك على لنكلي ونجيب على أسئلتك.", points: ["عرض للمنصة على نشاطك", "إجابة على أسئلتك عن الربط والباقات", "بدون أي التزام"], card: "موعدك" },
  en: { kicker: "Intro meeting", h1: "Book a meeting with the Linkly team", intro: "Pick a day and time that suit you. We'll show you Linkly and answer your questions.", points: ["A walkthrough for your business", "Answers on connecting channels and plans", "No commitment"], card: "Your meeting" }
} as const;

export default async function MeetingPage({ lang }: { lang: Lang }) {
  const text = copy[lang];
  const days = await openMeetingDays();
  return (
    <div className={shell.page} dir={lang === "en" ? "ltr" : "rtl"} lang={lang}>
      {lang === "en" ? <HtmlLangSync lang="en" dir="ltr" /> : null}
      <LandingNav lang={lang} anchorBase={lang === "en" ? "/en" : "/"} skipTo="main-content" />
      <div className="journey-shell"><main id="main-content" className="journey-page" tabIndex={-1}>
        <section className="journey-copy">
          <span className="journey-kicker">{text.kicker}</span>
          <h1>{text.h1}</h1>
          <p>{text.intro}</p>
          <ul className="journey-trust">{text.points.map((point) => <li key={point}>{point}</li>)}</ul>
        </section>
        <section className="journey-card">
          <div className="journey-card-head"><h2>{text.card}</h2></div>
          <MeetingForm initialDays={days} lang={lang} />
        </section>
      </main></div>
      <SiteFooter lang={lang} />
    </div>
  );
}
