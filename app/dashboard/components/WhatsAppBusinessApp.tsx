"use client";

import { useCallback, useEffect, useState } from "react";
import type { CoexistenceState } from "../../../lib/whatsapp-coexistence";
import { whatsappApiNumberPlan } from "../../../lib/business-activity";
import { useLanguage } from "../i18n";
import { usePlanAccess } from "../plan-access-context";

/**
 * The two ways to connect WhatsApp, kept apart: a plain API number, or a number that stays in the WhatsApp Business app
 * on the phone. `compact` is the pair of buttons shown on an already-connected channel.
 */
export function WhatsAppConnectChoice({ onConnect, compact = false }: { onConnect: (mode: "api" | "business_app") => void; compact?: boolean }) {
  const { t } = useLanguage();
  const { access, requestUpgrade } = usePlanAccess();
  const locked = !access.whatsappApiNumber;
  const connectApi = () => {
    if (!locked) return onConnect("api");
    requestUpgrade({
      title: t("هذه الطريقة غير متاحة في باقتك", "This way of connecting isn't in your plan"),
      description: t("ربط رقم جديد على API غير متاح في باقتك الحالية. الربط من تطبيق واتساب للأعمال متاح لك.", "Connecting a new API number isn't in your current plan. You can connect from the WhatsApp Business app."),
      targetPlan: whatsappApiNumberPlan(access.activity)
    });
  };
  if (compact) {
    return (
      <div className="wa-connect-compact">
        <p className="wa-connect-rule">{t("يُربط هنا رقم واتساب واحد بإحدى الطريقتين، وأي ربط جديد يحل محل الحالي.", "One WhatsApp number is connected here, in one of the two ways. A new connection replaces the current one.")}</p>
        <button type="button" onClick={() => onConnect("business_app")}>{t("ربط من تطبيق واتساب للأعمال", "Connect from the Business app")}</button>
        <button type="button" onClick={connectApi}>{locked ? "🔒 " : ""}{t("ربط رقم جديد (API)", "Connect a new API number")}</button>
      </div>
    );
  }
  return (
    <div className="wa-connect-choice">
      <p className="wa-connect-rule">{t("اختر طريقة واحدة: يُربط هنا رقم واتساب واحد.", "Choose one way: one WhatsApp number is connected here.")}</p>
      <section className="wa-bizapp" aria-label={t("رقم تطبيق واتساب للأعمال", "A WhatsApp Business app number")}>
        <h4>📱 {t("رقمي شغال في واتساب للأعمال بالجوال", "My number is in the WhatsApp Business app")}</h4>
        <p>{t("اربطه ويبقى شغالًا في جوالك، ثم أكّد الربط من الجوال.", "Connect it, keep using it on your phone, and confirm on the phone.")}</p>
        <ul className="yes">
          <li>{t("ترد من الجوال أو من لنكلي، وكل الردود تظهر في المحادثة", "Reply from the phone or from Linkly; every reply shows in the conversation")}</li>
          <li>{t("تنسخ جهات الاتصال ومحادثات آخر 6 أشهر (إذا وافقت من الجوال)", "Contacts and the last 6 months of chats are copied (if you agree on the phone)")}</li>
        </ul>
        <details>
          <summary>{t("قبل الربط: وش يتغير في الجوال؟", "Before connecting: what changes on the phone?")}</summary>
          <ul>
            <li>{t("يلزم تحديث تطبيق واتساب للأعمال (2.24.17 أو أحدث)", "The WhatsApp Business app must be up to date (2.24.17 or later)")}</li>
            <li>{t("القروبات لا تنتقل إلى لنكلي", "Group chats are not brought into Linkly")}</li>
            <li>{t("قوائم البث تتعطل وتبقى القديمة للقراءة فقط", "Broadcast lists are turned off; existing ones become read-only")}</li>
            <li>{t("تنقفل الرسائل المختفية، والعرض لمرة واحدة، والموقع المباشر", "Disappearing messages, view once and live location are turned off")}</li>
            <li>{t("الأجهزة المرتبطة تنفصل وقت الربط، وبعضها (ويندوز والساعة) غير مدعوم", "Linked devices are unlinked during setup; some (Windows, watches) are not supported")}</li>
            <li>{t("رسائلك من الجوال مجانية، ولا تفتح نافذة الـ24 ساعة في لنكلي", "Messages from the phone are free and do not open the 24-hour window in Linkly")}</li>
          </ul>
        </details>
        <button type="button" className="wa-connect-btn" onClick={() => onConnect("business_app")}>{t("ربط تطبيق واتساب للأعمال", "Connect the Business app")}</button>
        <small>{t("واتساب الشخصي العادي لا يمكن ربطه: حوّله أولًا إلى تطبيق واتساب للأعمال.", "A personal WhatsApp account cannot be connected: move it to the WhatsApp Business app first.")}</small>
      </section>
      <section className={`wa-bizapp${locked ? " locked" : ""}`} aria-label={t("رقم جديد على API", "A new API number")}>
        <h4>🆕 {t("رقم جديد (API فقط)", "A new number (API only)")}</h4>
        <p>{t("لرقم غير مستخدم في أي تطبيق واتساب. يشتغل من لنكلي فقط.", "For a number not used in any WhatsApp app. It works from Linkly only.")}</p>
        <ul className="yes">
          <li>{t("محادثات وقوالب وحملات ورد آلي", "Conversations, templates, campaigns and auto-reply")}</li>
          <li>{t("سرعة إرسال أعلى للحملات", "Faster sending for campaigns")}</li>
        </ul>
        <button type="button" className="wa-connect-btn" onClick={connectApi}>{locked ? t(`🔒 متاح من ${whatsappApiNumberPlan(access.activity)}`, `🔒 From ${whatsappApiNumberPlan(access.activity)}`) : t("ربط رقم جديد", "Connect a new number")}</button>
      </section>
    </div>
  );
}

/** Shown for a connected Business app number: the copying of contacts and old chats, and a removal done on the phone. */
export function WhatsAppBusinessAppStatus({ connected }: { connected: boolean }) {
  const { t } = useLanguage();
  const [state, setState] = useState<CoexistenceState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/meta/whatsapp-business-app", { cache: "no-store" }).catch(() => null);
    const result = await response?.json().catch(() => null) as { data?: { state: CoexistenceState | null } } | null;
    if (response?.ok && result?.data) setState(result.data.state);
  }, []);

  const copying = state?.historyStatus === "requested" || state?.historyStatus === "receiving";
  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    const timer = copying ? window.setInterval(() => void load(), 10_000) : undefined;
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [load, copying, connected]);

  async function retry() {
    setBusy(true);
    setError("");
    const response = await fetch("/api/meta/whatsapp-business-app", { method: "POST" }).catch(() => null);
    const result = await response?.json().catch(() => null) as { data?: { state: CoexistenceState | null }; error?: string } | null;
    if (response?.ok && result?.data) setState(result.data.state);
    else setError(result?.error || t("تعذر طلب المزامنة. حاول مرة أخرى.", "Couldn't request the sync. Try again."));
    setBusy(false);
  }

  if (!state) return null;
  if (state.disconnectedAt) {
    return (
      <div className="wa-bizapp removed" role="alert">
        <h4>⚠️ {t("انفصل الرقم من تطبيق واتساب للأعمال", "The number was disconnected from the WhatsApp Business app")}</h4>
        <p>{t("لن تصل الرسائل إلى لنكلي حتى تربط الرقم من جديد.", "Messages will not reach Linkly until you connect the number again.")}</p>
      </div>
    );
  }

  const history: Record<CoexistenceState["historyStatus"], string> = {
    not_requested: t("لم تُطلب بعد", "Not requested yet"),
    requested: t("بانتظار الجوال… أبقِ تطبيق واتساب للأعمال مفتوحًا", "Waiting for the phone… keep the WhatsApp Business app open"),
    receiving: t(`جارٍ النسخ ${state.historyProgress}٪`, `Copying ${state.historyProgress}%`),
    complete: t("اكتمل النسخ", "Copy complete"),
    declined: t("لم تُشارك: اخترت عدم مشاركة المحادثات من الجوال", "Not shared: sharing chats was declined on the phone"),
    failed: t("تعذر طلبها من Meta", "Meta did not accept the request")
  };
  return (
    <div className="wa-bizapp status" role="region" aria-label={t("تطبيق واتساب للأعمال", "WhatsApp Business app")}>
      <h4>📱 {t("مربوط مع تطبيق واتساب للأعمال", "Connected with the WhatsApp Business app")}</h4>
      <p>{t("ردودك من الجوال تظهر هنا تلقائيًا.", "Replies written on your phone appear here automatically.")}</p>
      <dl>
        <div><dt>{t("المحادثات السابقة", "Past chats")}</dt><dd>{history[state.historyStatus]}{state.importedMessages ? ` · ${state.importedMessages.toLocaleString("en-US")} ${t("رسالة", "messages")}` : ""}</dd></div>
        <div><dt>{t("جهات الاتصال", "Contacts")}</dt><dd>{state.contactsCount ? `${state.contactsCount.toLocaleString("en-US")} ${t("اسم", "names")}` : state.contactsRequested ? t("بانتظار الجوال…", "Waiting for the phone…") : t("لم تُطلب بعد", "Not requested yet")}</dd></div>
      </dl>
      {copying ? <progress max={100} value={state.historyProgress} aria-label={t("تقدم النسخ", "Copy progress")} /> : null}
      {state.canRetrySync ? <button type="button" className="wa-bizapp-retry" disabled={busy} onClick={() => void retry()}>{busy ? t("جارٍ الطلب…", "Requesting…") : t("أعد طلب المزامنة", "Request the sync again")}</button> : null}
      {error ? <small role="alert">{error}</small> : null}
      <small>{t("لفصل الرقم: من الجوال الإعدادات ← الحساب ← منصة الأعمال ← فصل الحساب.", "To disconnect: on the phone, Settings → Account → Business Platform → Disconnect account.")}</small>
    </div>
  );
}
