"use client";

import Image from "next/image";
import Link from "next/link";
import { emptyBreakdown, formatBytes, STORAGE_KIND_LABELS, STORAGE_KINDS, storageMeter, totalBytes } from "../../../lib/storage";
import InboxBackLink from "../../dashboard/components/InboxBackLink";
import type { AccountStorage } from "../../../lib/storage-account";
import { useStoredLanguage } from "../../useStoredLanguage";
import type { StorageSale } from "../../../lib/storage-addon";
import BuyStorage from "./BuyStorage";
import ExtraStorage from "./ExtraStorage";

type Props = { branding: { name: string; logoDataUrl: string }; storage: AccountStorage | null; sale: StorageSale | null; taxed: boolean; bought: boolean };

/** The account's files, and how much of its package's size they take when one is set. It informs: nothing is stopped. */
export default function StorageClient({ branding, storage, sale, taxed, bought }: Props) {
  const breakdown = storage?.breakdown ?? emptyBreakdown();
  const capacityGb = storage?.capacityGb ?? 0;
  const [lang, setLang] = useStoredLanguage("ar");
  const en = lang === "en";
  const t = (ar: string, english: string) => (en ? english : ar);
  const used = totalBytes(breakdown);
  const meter = storageMeter(used, capacityGb);
  const capacity = t(`${capacityGb} جيجا`, `${capacityGb} GB`);
  // The bar's full length is the package's size; with none set, it simply shows how the files divide.
  const width = !used ? 0 : meter ? Math.max(Math.min(meter.percent, 100), 1.5) : 100;

  return (
    <main className="billing-page" dir={en ? "ltr" : "rtl"}>
      <header className="billing-header billing-main-header">
        <div className="billing-header-brand"><Image src={branding.logoDataUrl} alt={branding.name} width={64} height={35} unoptimized={branding.logoDataUrl.startsWith("data:")} /><b>{branding.name}</b></div>
        <div className="billing-lang-toggle">
          <button type="button" aria-pressed={!en} className={!en ? "active" : ""} onClick={() => setLang("ar")}>العربية</button>
          <button type="button" aria-pressed={en} className={en ? "active" : ""} onClick={() => setLang("en")}>English</button>
        </div>
        <InboxBackLink language={lang} className="billing-back" />
      </header>

      <div className="storage-page">
        <h1>{t("التخزين", "Storage")}</h1>
        <p className="storage-sub">{t("المساحة التي تأخذها ملفات حسابكم.", "The space your account's files take up.")}</p>

        {bought ? <p className="billing-success" role="status">{t("تمت إضافة المساحة إلى حسابكم.", "The storage was added to your account.")}</p> : null}
        {!storage ? <p className="billing-error" role="alert">{t("تعذر قياس المساحة الآن. حدّث الصفحة بعد قليل.", "Storage could not be measured right now. Refresh in a moment.")}</p> : (
          <section className="storage-card" aria-label={t("استخدام المساحة", "Storage use")}>
            <div className="storage-head">
              <p><b>{formatBytes(used, lang)}</b><span>{meter ? t(`من ${capacity}`, `of ${capacity}`) : t("مستخدمة", "used")}</span></p>
              {meter ? <strong data-level={meter.level}>{meter.percent}%</strong> : null}
            </div>
            <div className="storage-bar" {...(meter ? { role: "progressbar", "aria-label": t("المساحة المستخدمة", "Storage used"), "aria-valuenow": Math.min(meter.percent, 100), "aria-valuemin": 0, "aria-valuemax": 100 } : { role: "img", "aria-label": t("توزيع المساحة", "How the space divides") })}>
              <div style={{ width: `${width}%` }}>
                {STORAGE_KINDS.filter((kind) => breakdown[kind] > 0).map((kind) => <span key={kind} data-kind={kind} style={{ flexGrow: breakdown[kind] }} title={`${STORAGE_KIND_LABELS[kind][lang]}: ${formatBytes(breakdown[kind], lang)}`} />)}
              </div>
            </div>
            {storage.addon.entitledGb > 0 && meter ? <p className="storage-extra">{t(`${storage.planGb} جيجا من الباقة + ${storage.addon.entitledGb} جيجا إضافية`, `${storage.planGb} GB from your package + ${storage.addon.entitledGb} GB extra`)}</p> : null}
            <ul className="storage-kinds">
              {STORAGE_KINDS.map((kind) => <li key={kind}><i data-kind={kind} /><span>{STORAGE_KIND_LABELS[kind][lang]}</span><b>{formatBytes(breakdown[kind], lang)}</b></li>)}
            </ul>
            {meter && meter.level !== "ok" ? <p className="storage-warning" role="status" data-level={meter.level}>{meter.level === "over" ? t("تجاوزتم المساحة المحددة لباقتكم. تواصلوا معنا أو اختاروا باقة أكبر.", "You are over your package's storage. Contact us or choose a larger package.") : t("اقتربتم من المساحة المحددة لباقتكم.", "You are close to your package's storage.")}</p> : null}
          </section>
        )}
        {storage && (storage.addon.gb > 0 || storage.addon.endingGb > 0) ? <ExtraStorage addon={storage.addon} renewalAt={storage.renewalAt} lang={lang} /> : null}
        {sale ? <BuyStorage sale={sale} taxed={taxed} lang={lang} urgent={Boolean(meter && meter.level !== "ok")} /> : null}
        <p className="storage-plans-link"><Link href="/billing">{t("الباقات والاشتراك", "Plans and billing")}</Link></p>
      </div>
    </main>
  );
}
