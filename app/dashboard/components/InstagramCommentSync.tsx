"use client";

import { useState } from "react";
import { useLanguage } from "../i18n";

type Result = { posts: number; counted: number; returned: number; added: number };

/** Asks Instagram for the recent comments on the account's posts and adds the new ones to the inbox. */
export default function InstagramCommentSync() {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");

  async function sync() {
    setBusy(true);
    setError("");
    setResult(null);
    const response = await fetch("/api/instagram/sync-comments", { method: "POST" }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (response?.ok && payload?.ok) setResult(payload.data);
    else setError(payload?.error || t("تعذر جلب التعليقات", "Could not fetch the comments"));
    setBusy(false);
  }

  return (
    <div className="ig-comment-sync">
      <button className="btn soft" type="button" disabled={busy} onClick={sync}>
        {busy ? t("جاري الجلب…", "Fetching…") : t("جلب التعليقات", "Fetch comments")}
      </button>
      <small>{t("يجلب تعليقات آخر 7 أيام على أحدث منشوراتك إلى المحادثات.", "Brings the last 7 days of comments on your latest posts into Conversations.")}</small>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {result ? (
        <p role="status">
          {t(`المنشورات المفحوصة: ${result.posts}، التعليقات عليها: ${result.counted}، التي أرجعها انستقرام: ${result.returned}، الجديدة المضافة: ${result.added}.`, `Posts checked: ${result.posts}, comments on them: ${result.counted}, returned by Instagram: ${result.returned}, new ones added: ${result.added}.`)}
          {result.counted > 0 && result.returned === 0 ? ` ${t("انستقرام لا يعرض التعليقات للتطبيق حتى تُعتمد صلاحية التعليقات.", "Instagram doesn't show the comments to the app until the comments permission is approved.")}` : ""}
        </p>
      ) : null}
    </div>
  );
}
