import b from "./google-play.module.css";

export const PLAY_URL = "https://play.google.com/store/apps/details?id=com.linklysa.app";

const copy = {
  ar: { small: "حمّل التطبيق من", label: "حمّل تطبيق لنكلي من Google Play" },
  en: { small: "Get the app on", label: "Get the Linkly app on Google Play" }
} as const;

export function GooglePlayIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 512 512" aria-hidden="true">
      <path fill="#00c3ff" d="M47 0C34 6.8 25.3 19.2 25.3 35.3v441.3c0 16.1 8.7 28.5 21.7 35.3l256.6-256L47 0z" />
      <path fill="#00e676" d="M325.3 234.3 104.6 13l280.8 161.2-60.1 60.1z" />
      <path fill="#ffd000" d="m472.2 225.6-58.9-34.1-65.7 64.5 65.7 64.5 60.1-34.1c18-14.3 18-46.5-1.2-60.8z" />
      <path fill="#ff3a44" d="m104.6 499 280.8-161.2-60.1-60.1L104.6 499z" />
    </svg>
  );
}

/** Download button for the Android app, straight to its Google Play page. */
export default function GooglePlayBadge({ lang }: { lang: "ar" | "en" }) {
  const text = copy[lang];
  return (
    <a className={b.badge} href={`${PLAY_URL}&hl=${lang}`} target="_blank" rel="noopener noreferrer" aria-label={text.label}>
      <GooglePlayIcon className={b.icon} />
      <span><small>{text.small}</small><b dir="ltr">Google Play</b></span>
    </a>
  );
}
