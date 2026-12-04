"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLanguage } from "../i18n";
import type { QuickReply, MessageTemplate } from "../types";

type Props = {
  templates: MessageTemplate[];
  selected: string;
  /** A template that just failed for this conversation: it cannot be sent again as it is. */
  failed?: { template: string; error: string } | null;
  openerPending: boolean;
  windowExpired: boolean;
  quickReplies: Array<{ reply: QuickReply; template?: MessageTemplate }>;
  labelOf: (name: string) => string;
  onSelect: (name: string) => void;
  onSend: (name: string) => void | Promise<void>;
  onClose: () => void;
};

/** The approved templates in a window of their own, with the text of each one, so the composer area stays small. */
export function TemplatePickerDialog({ templates, selected, failed, openerPending, windowExpired, quickReplies, labelOf, onSelect, onSend, onClose }: Props) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const active = templates.some((template) => template.name === selected) ? selected : templates[0]?.name || "";
  const blocked = busy || !active || failed?.template === active;

  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onClose]);

  async function send(name: string) {
    setBusy(true);
    try {
      await onSend(name);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="tpl-modal" role="dialog" aria-modal="true" aria-label={t("إرسال قالب معتمد", "Send an approved template")} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="tpl-card">
        <header>
          <h2>{t("إرسال قالب معتمد", "Send an approved template")}</h2>
          <button type="button" className="tpl-close" aria-label={t("إغلاق", "Close")} onClick={onClose}>×</button>
        </header>
        {!windowExpired ? <p className="tpl-note">{t("يمكنك إرسال قالب معتمد حتى لو كانت نافذة الرد مفتوحة.", "You can send an approved template even while the reply window is open.")}</p> : null}
        {failed ? <p className="form-error" role="alert">{t(`تعذر تسليم آخر قالب: ${failed.error}. اختر غيره أو راجع إعدادات القناة.`, `The last template wasn't delivered: ${failed.error}. Pick another or check the channel settings.`)}</p> : null}
        <div className="tpl-list" role="radiogroup" aria-label={t("القوالب المعتمدة", "Approved templates")}>
          {templates.length ? templates.map((template) => (
            <button key={template.name} type="button" role="radio" aria-checked={active === template.name} className={active === template.name ? "on" : ""} onClick={() => onSelect(template.name)}>
              <b>{labelOf(template.name)}</b>
              <span>{template.message}</span>
            </button>
          )) : <p className="tpl-empty">{openerPending ? t("رسالة فتح المحادثة قيد مراجعة واتساب", "The chat-opening message is under WhatsApp review") : t("لا توجد قوالب تسويقية معتمدة", "No approved marketing templates")}</p>}
        </div>
        {quickReplies.length ? (
          <details className="tpl-quick">
            <summary>{t("ردود الفريق السريعة (تُرسل كقالب معتمد)", "Team quick replies (sent as an approved template)")}</summary>
            <div>
              {quickReplies.map(({ reply, template }) => (
                <button className="btn soft" type="button" key={reply.id} disabled={busy || !template} title={template ? t(`سيُرسل قالب ${template.name}`, `Sends the ${template.name} template`) : t("لا يوجد قالب معتمد", "No approved template available")} onClick={() => template && void send(template.name)}>
                  {reply.shortcut}
                </button>
              ))}
            </div>
          </details>
        ) : null}
        <footer>
          <button className="btn primary" type="button" disabled={blocked} onClick={() => void send(active)}>{busy ? t("جارٍ الإرسال…", "Sending…") : t("إرسال القالب", "Send template")}</button>
          <button className="btn soft" type="button" onClick={onClose}>{t("إلغاء", "Cancel")}</button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
