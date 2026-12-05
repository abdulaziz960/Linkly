"use client";

import { useEffect, useState } from "react";
import { FAILURE_DETAIL, type FailureReasonKey } from "../../../lib/campaign-metrics";
import { DEFAULT_RESEND_REASONS, RESEND_BATCH_SIZES, RESENDABLE_REASONS, type ResendSummary } from "../../../lib/campaign-resend-reasons";
import { formatNumber } from "../../../lib/format";
import CustomSelect from "../../components/CustomSelect";
import { useLanguage } from "../i18n";

const SHORT_LABELS: Partial<Record<FailureReasonKey, [string, string]>> = {
  payment_issue: ["مشكلة في الدفع لدى Meta", "Payment problem at Meta"],
  rate_limit: ["تجاوز حد سرعة الإرسال", "Sending rate exceeded"],
  insufficient_balance: ["الرصيد لم يكفِ", "Not enough balance"],
  meta_limit: ["حد الرسائل التسويقية", "Marketing message limit"],
  other: ["سبب آخر", "Another reason"],
  unregistered: ["الرقم ما عليه واتساب", "Not on WhatsApp"],
  meta_experiment: ["اختبارات Meta", "Meta experiment"],
  recipient_blocked: ["أوقف رسائل الأعمال أو حظر الرقم", "Turned business messages off"],
  rejected: ["رقم أو رسالة غير صالحة", "Invalid number or message"],
  outside_window: ["خارج نافذة 24 ساعة", "Outside the 24-hour window"]
};

const HINTS: Partial<Record<FailureReasonKey, [string, string]>> = {
  payment_issue: ["أصلح طريقة الدفع في WhatsApp Manager قبل الإرسال", "Fix the payment method in WhatsApp Manager first"],
  rate_limit: ["الأرقام سليمة. الأفضل دفعات صغيرة", "The numbers are fine. Smaller batches work better"],
  meta_limit: ["انتظر يومًا على الأقل، والإعادة السريعة تُرفض", "Wait at least a day: a quick retry is refused"],
  other: ["راجع السبب في تقرير الحملة أولًا", "Check the reason in the campaign report first"]
};

/** Resending a campaign to the numbers that did not get it, chosen by why they did not. */
export default function CampaignResendDialog({ campaignId, campaignName, onClose, onSent }: { campaignId: string; campaignName: string; onClose: () => void; onSent: (queued: number) => void }) {
  const { t } = useLanguage();
  const [summary, setSummary] = useState<ResendSummary | null>(null);
  const [chosen, setChosen] = useState<FailureReasonKey[]>(DEFAULT_RESEND_REASONS);
  const [limit, setLimit] = useState("500");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/campaigns/${campaignId}/resend`, { cache: "no-store" })
      .then((response) => response.json().catch(() => null))
      .then((body) => {
        if (cancelled) return;
        if (body?.ok) setSummary(body.data);
        else setError(body?.error || t("تعذر قراءة الأرقام", "Could not read the numbers"));
      })
      .catch(() => { if (!cancelled) setError(t("تعذر قراءة الأرقام", "Could not read the numbers")); });
    return () => { cancelled = true; };
  }, [campaignId, t]);

  const resendable = summary?.reasons.filter((reason) => RESENDABLE_REASONS.includes(reason.key)) ?? [];
  const blocked = summary?.reasons.filter((reason) => !RESENDABLE_REASONS.includes(reason.key)) ?? [];
  const picked = resendable.filter((reason) => chosen.includes(reason.key)).reduce((sum, reason) => sum + reason.count, 0);
  const sending = Number(limit) > 0 ? Math.min(picked, Number(limit)) : picked;
  const label = (key: FailureReasonKey) => t(...(SHORT_LABELS[key] ?? FAILURE_DETAIL[key]));

  async function send() {
    setBusy(true);
    setError("");
    const response = await fetch(`/api/campaigns/${campaignId}/resend`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reasons: resendable.map((reason) => reason.key).filter((key) => chosen.includes(key)), limit: Number(limit) }) }).catch(() => null);
    const body = await response?.json().catch(() => null) as { ok?: boolean; data?: { queued: number }; error?: string } | null;
    setBusy(false);
    if (response?.ok && body?.data) onSent(body.data.queued);
    else setError(body?.error || t("تعذرت إعادة الإرسال", "Could not resend"));
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="account-modal campaign-resend-modal" role="dialog" aria-modal="true" aria-label={t(`إعادة الإرسال حسب السبب ${campaignName}`, `Resend by reason ${campaignName}`)} onClick={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <button className="icon-btn icon-btn-close" type="button" aria-label={t("إغلاق", "Close")} onClick={onClose}>×</button>
          <h2>{t("إعادة الإرسال حسب السبب", "Resend by reason")} - {campaignName}</h2>
        </header>
        <div className="account-modal-body campaign-resend-body">
          {!summary && !error ? <p>{t("جارٍ التحميل...", "Loading...")}</p> : null}
          {summary && !summary.reasons.length ? <p>{t("لا توجد أرقام لم تصلها الحملة.", "Every number got this campaign.")}</p> : null}
          {resendable.length ? (
            <fieldset>
              <legend>{t("اختر من تعيد له الإرسال", "Choose who to resend to")}</legend>
              {resendable.map((reason) => (
                <label key={reason.key} className="campaign-resend-row">
                  <input type="checkbox" checked={chosen.includes(reason.key)} onChange={(event) => setChosen((current) => event.target.checked ? [...current, reason.key] : current.filter((key) => key !== reason.key))} />
                  <span><b>{label(reason.key)}</b>{HINTS[reason.key] ? <small>{t(...HINTS[reason.key]!)}</small> : null}</span>
                  <em>{formatNumber(reason.count)}</em>
                </label>
              ))}
            </fieldset>
          ) : null}
          {blocked.length ? (
            <div className="campaign-resend-blocked">
              <b>{t("لا يُعاد لهم الإرسال (سيفشل مرة أخرى)", "Not resent (it would fail again)")}</b>
              <ul>{blocked.map((reason) => <li key={reason.key}><span>{label(reason.key)}</span><em>{formatNumber(reason.count)}</em></li>)}</ul>
            </div>
          ) : null}
          {resendable.length && summary ? (
            <>
              <label className="campaign-resend-batch">{t("حجم الدفعة", "Batch size")}
                <CustomSelect value={limit} onChange={setLimit} options={RESEND_BATCH_SIZES.map((size) => ({ value: String(size), label: size ? formatNumber(size) : t("الكل", "All") }))} />
              </label>
              <p className="campaign-resend-total">{t(`سترسل الآن إلى ${formatNumber(sending)} من ${formatNumber(picked)} رقم · رصيدك ${formatNumber(summary.balance)} رسالة`, `Sending to ${formatNumber(sending)} of ${formatNumber(picked)} numbers now · balance ${formatNumber(summary.balance)} messages`)}</p>
              {summary.balance < sending ? <p className="campaign-resend-warn" role="alert">{t("رصيدك لا يكفي لهذه الدفعة: يتوقف الإرسال عند نفاده.", "Your balance does not cover this batch: sending stops when it runs out.")}</p> : null}
              <small>{t("تُخصم رسالة من رصيدك عن كل رقم يُرسل له من جديد، وترجع لرصيدك إذا لم تصل.", "One message credit is used for each number sent again, and returned if it does not arrive.")}</small>
            </>
          ) : null}
          {error ? <p className="campaign-resend-warn" role="alert">{error}</p> : null}
        </div>
        <footer className="modal-foot">
          <button className="btn soft" type="button" onClick={onClose}>{t("إلغاء", "Cancel")}</button>
          <button className="btn primary" type="button" disabled={busy || sending < 1 || !summary || summary.balance < 1} onClick={() => void send()}>{busy ? t("جارٍ الإرسال…", "Sending…") : t(`إعادة الإرسال (${formatNumber(sending)})`, `Resend (${formatNumber(sending)})`)}</button>
        </footer>
      </div>
    </div>
  );
}
