// Shared by the server (lib/conversation-analysis.ts) and the analytics page: no server imports here.

export type Sentiment = "positive" | "neutral" | "negative";
export type TopicHealth = "attention" | "watch" | "good";

export const SENTIMENT_LABELS: Record<Sentiment, { ar: string; en: string }> = {
  positive: { ar: "راضٍ", en: "Satisfied" },
  neutral: { ar: "محايد", en: "Neutral" },
  negative: { ar: "منزعج", en: "Upset" }
};

export type ConversationSummary = { summary: string; topic: string; sentiment: Sentiment; createdAt: string; stale: boolean };
export type TopicConversation = { id: string; customer: string; phone: string; channel: string; assignee: string; lastMessageAt: string; summary: string; sentiment: Sentiment; stale: boolean };
export type TopicGroup = { name: string; health: TopicHealth; conversations: TopicConversation[] };
export type TopicAnalytics = { total: number; analyzed: number; pending: number; available: boolean; sentiments: Record<Sentiment, number>; topics: TopicGroup[] };

/** A topic is judged by the average feeling of its customers: upset counts -1, satisfied +1. */
export function topicHealth(sentiments: Sentiment[]): TopicHealth {
  if (!sentiments.length) return "watch";
  const average = sentiments.reduce((sum, item) => sum + (item === "positive" ? 1 : item === "negative" ? -1 : 0), 0) / sentiments.length;
  return average <= -0.25 ? "attention" : average >= 0.35 ? "good" : "watch";
}

/** Why an analysis could not run, in words for the person who asked for it. */
export function analysisProblem(reason: string): { ar: string; en: string } {
  const messages: Record<string, { ar: string; en: string }> = {
    disabled: { ar: "مساعد الذكاء الاصطناعي معطّل. يفعّله مالك الحساب من إعدادات AI.", en: "The AI assistant is off. The account owner can switch it on in AI settings." },
    usage_limit: { ar: "انتهى رصيد طلبات الذكاء لهذه الفترة.", en: "The AI request allowance for this period is used up." },
    budget_limit: { ar: "وصل المساعد المُدار لحد ميزانية هذا الشهر.", en: "The managed assistant reached this month's budget." },
    plan_upgrade_required: { ar: "التحليل بالذكاء غير مشمول في باقة الحساب. أضف مفتاحك الخاص من إعدادات AI أو رقِّ الباقة.", en: "AI analysis is not in this plan. Add your own key in AI settings or upgrade." },
    managed_not_ready: { ar: "اتصال مساعد AI غير مكتمل. راجع إدارة المنصة.", en: "The AI connection is not set up. Contact the platform team." },
    key_unavailable: { ar: "تعذر قراءة مفتاح AI. أعد حفظه من الإعدادات.", en: "The AI key could not be read. Save it again in settings." },
    no_messages: { ar: "لا توجد رسائل من العميل لتلخيصها.", en: "There are no customer messages to summarize." },
    excluded_channel: { ar: "التحليل بالذكاء غير متاح لهذه القناة.", en: "AI analysis is not available for this channel." }
  };
  return messages[reason] ?? { ar: "تعذر التحليل الآن. حاول مرة أخرى.", en: "The analysis could not run. Try again." };
}
