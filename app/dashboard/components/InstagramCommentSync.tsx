"use client";

import { useState } from "react";
import { useLanguage } from "../i18n";

type Result = { posts: number; counted: number; returned: number; added: number; skipped?: { existing: number; own: number; old: number; anonymous: number } };

/** Asks Instagram for the recent comments on the account's posts and adds the new ones to the inbox. */
export default function InstagramCommentSync({ channel = "instagram" }: { channel?: "instagram" | "tiktok" }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");

  const skipped = result?.skipped
    ? ([
        [result.skipped.existing, t("موجودة من قبل", "already in Conversations")],
        [result.skipped.own, t("من حسابك أنت", "written by your own account")],
        [result.skipped.old, t("أقدم من 7 أيام", "older than 7 days")],
        [result.skipped.anonymous, t("بدون اسم صاحبها", "without an author")]
      ] as const).filter(([count]) => count > 0).map(([count, label]) => `${label}: ${count}`).join(t("، ", ", "))
    : "";

  async function sync() {
    setBusy(true);
    setError("");
    setResult(null);
    const response = await fetch(`/api/${channel}/sync-comments`, { method: "POST" }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    if (response?.ok && payload?.ok) setResult(payload.data);
    else setError(payload?.error || t("تعذر جلب التعليقات", "Could not fetch the comments"));
    setBusy(false);
  }

  return (
    <div className="ig-comment-sync">
      {channel === "tiktok" ? (
        <a className="btn soft" href="/api/tiktok-accounts/connect" style={{ textDecoration: "none" }}>{t("ربط صلاحية التعليقات من TikTok", "Allow comments from TikTok")}</a>
      ) : null}
      <button className="btn soft" type="button" disabled={busy} onClick={sync}>
        {busy ? t("جاري الجلب…", "Fetching…") : t("جلب التعليقات", "Fetch comments")}
      </button>
      <small>{t(channel === "tiktok" ? "يجلب تعليقات آخر 7 أيام على أحدث فيديوهاتك إلى المحادثات." : "يجلب تعليقات آخر 7 أيام على أحدث منشوراتك إلى المحادثات.", channel === "tiktok" ? "Brings the last 7 days of comments on your latest videos into Conversations." : "Brings the last 7 days of comments on your latest posts into Conversations.")}</small>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {result ? (
        <p role="status">
          {t(`المنشورات المفحوصة: ${result.posts}، التعليقات عليها: ${result.counted}، التي أرجعها انستقرام: ${result.returned}، الجديدة المضافة: ${result.added}.`, `Posts checked: ${result.posts}, comments on them: ${result.counted}, returned by Instagram: ${result.returned}, new ones added: ${result.added}.`)}
          {skipped ? ` ${t("لم تُضف", "Not added")} — ${skipped}.` : ""}
          {result.counted > 0 && result.returned === 0 ? ` ${t("انستقرام لا يعرض التعليقات للتطبيق حتى تُعتمد صلاحية التعليقات.", "Instagram doesn't show the comments to the app until the comments permission is approved.")}` : ""}
        </p>
      ) : null}
    </div>
  );
}
