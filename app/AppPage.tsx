import Image from "next/image";
import Link from "next/link";
import QRCode from "qrcode";
import AppPhone from "./AppPhone";
import { Shell, type Lang } from "./ProductPages";
import inbox from "../public/assets/app-inbox.webp";
import s from "./page.module.css";
import a from "./app-page.module.css";

const PLAY_URL = "https://play.google.com/store/apps/details?id=com.linklysa.app";

const copy = {
  ar: {
    name: "تطبيق أندرويد", h1: "عميلك يراسلك، وجوالك ينبّهك",
    intro: "تطبيق لنكلي لأندرويد يجمع محادثات واتساب وإنستقرام وباقي قنواتك في جوالك، ويرسل لك تنبيه مع رسائل عملائك.",
    get: "حمّل التطبيق من Google Play", qr: "وجّه كاميرا جوالك هنا لتحميله",
    inboxAlt: "صندوق الوارد في تطبيق لنكلي: أسماء العملاء وقنواتهم ومدة انتظار كل واحد منهم",
    insideTitle: "نفس صندوق فريقك، في جيبك",
    inside: [
      ["تعرف من ينتظرك أكثر", "جنب كل محادثة مدة انتظار العميل وقناته، فتبدأ باللي تأخر عليه الرد."],
      ["ترد مثل ما ترد من المكتب", "ردودك السريعة والقوالب والملاحظات الخاصة معك، وتسند المحادثة لزميلك من نفس الشاشة."],
      ["تتابع فريقك وأنت برا", "سرعة أول رد، والمحادثات المفتوحة والمغلقة، وأداء كل موظف."],
      ["كل موظف يشوف اللي يخصه", "الأقسام تظهر حسب صلاحيات الموظف وباقة شركتك، مثل لوحة التحكم."]
    ],
    needTitle: "قبل ما تحمّله",
    need: [
      ["حساب لنكلي", "تدخل بنفس بريدك وكلمة سرك. ما عندك حساب؟", "أنشئه من الموقع", "/signup"],
      ["جوال أندرويد", "التطبيق متاح لأندرويد حاليًا. على الآيفون تقدر تستخدم لنكلي من المتصفح.", "سجّل دخولك", "/login"],
      ["السماح بالإشعارات", "وافق عليها أول ما تدخل، عشان يوصلك التنبيه والتطبيق مقفل.", "", ""]
    ]
  },
  en: {
    name: "Android app", h1: "Customers write, and your phone tells you",
    intro: "Linkly for Android puts your WhatsApp, Instagram and other conversations on your phone, and notifies you when customers write.",
    get: "Get the app on Google Play", qr: "Point your phone's camera here to get it",
    inboxAlt: "The inbox in the Linkly app: customers' names, their channels and how long each has been waiting",
    insideTitle: "Your team's inbox, in your pocket",
    inside: [
      ["See who has waited longest", "Each conversation shows its channel and how long the customer has been waiting, so you start with the late ones."],
      ["Reply the way you do at your desk", "Your quick replies, templates and private notes are there, and you can assign a conversation to a colleague from the same screen."],
      ["Follow your team while you are out", "First-reply speed, open and closed conversations, and each employee's performance."],
      ["Everyone sees their own work", "Sections follow the employee's permissions and your company's plan, as in the dashboard."]
    ],
    needTitle: "Before you download it",
    need: [
      ["A Linkly account", "Sign in with the same email and password. No account yet?", "Create one on the website", "/signup"],
      ["An Android phone", "The app is on Android for now, and its interface is in Arabic. On an iPhone, use Linkly in the browser.", "Sign in", "/login"],
      ["Notifications allowed", "Accept them when you first sign in, so alerts reach you while the app is closed.", "", ""]
    ]
  }
} as const;

export default async function AppPage({ lang }: { lang: Lang }) {
  const text = copy[lang];
  const store = `${PLAY_URL}&hl=${lang}`;
  const qr = await QRCode.toString(PLAY_URL, { type: "svg", margin: 0, color: { dark: "#062725", light: "#0000" } });
  return (
    <Shell lang={lang} path="/app" name={text.name} mobileCta={<a className={s.mobileCta} href={store}>{text.get}</a>}>
      <section className={a.hero}>
        <div className={a.heroInner}>
          <div className={a.words}>
            <h1>{text.h1}</h1>
            <p>{text.intro}</p>
            <a className={a.get} href={store}>{text.get}</a>
            <div className={a.qr}>
              <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: qr }} />
              <p>{text.qr}</p>
            </div>
          </div>
          <AppPhone lang={lang} />
        </div>
      </section>
      <section className={`${s.section} ${a.inside}`}>
        <div className={a.shot}><Image src={inbox} alt={text.inboxAlt} sizes="(max-width: 980px) 78vw, 400px" /></div>
        <div>
          <h2>{text.insideTitle}</h2>
          <dl>{text.inside.map(([title, body]) => <div key={title}><dt>{title}</dt><dd>{body}</dd></div>)}</dl>
        </div>
      </section>
      <section className={a.need}>
        <div>
          <h2>{text.needTitle}</h2>
          <ul role="list">
            {text.need.map(([title, body, label, href]) => (
              <li key={title}><h3>{title}</h3><p>{body} {href ? <Link href={href}>{label}</Link> : null}</p></li>
            ))}
          </ul>
        </div>
      </section>
    </Shell>
  );
}
