// The texts of the features and "how it works" pages, and the four start steps the home page also shows.
// Every claim here describes something the product does today; what each plan includes stays on the pricing page
// (lib/plan-comparison.ts), so an edit to a plan never makes these pages wrong.
type Item = readonly [title: string, text: string];
export type FeatureGroup = { id: string; title: string; copy: string; items: readonly Item[] };
type Lang = "ar" | "en";

export const START_STEPS = {
  ar: [["1", "أنشئ حسابك", "ابدأ التجربة وأكمل بيانات نشاطك."], ["2", "اربط قنواتك", "جهّز القنوات المتاحة لنشاطك."], ["3", "أضف فريقك", "حدد الموظفين والفرق والصلاحيات."], ["4", "ابدأ الرد", "وزّع المحادثات وتابع الأداء."]],
  en: [["1", "Create your account", "Start the trial and complete your business details."], ["2", "Connect your channels", "Set up the channels available for your business."], ["3", "Add your team", "Define employees, teams and permissions."], ["4", "Start replying", "Route conversations and track performance."]]
} as const;

export const FEATURE_GROUPS: Record<Lang, readonly FeatureGroup[]> = {
  ar: [
    {
      id: "inbox", title: "الصندوق والفريق", copy: "كل رسالة لها مكان واحد ومسؤول واحد.",
      items: [
        ["صندوق وارد موحد", "رسائل قنواتك كلها في شاشة واحدة، ومعها سجل العميل ومحادثاته السابقة."],
        ["توزيع المحادثات", "أسند المحادثة لموظف أو فريق، وتنتقل بينهم مع كامل سياقها."],
        ["حالات ووسوم", "ميّز الجديد والمفتوح والمحلول، ورتّب المحادثات بوسوم تناسب شغلك."],
        ["ردود سريعة", "احفظ إجاباتك المتكررة وأرسلها بضغطة بدل ما تكتبها كل مرة."],
        ["تصعيد المتأخر", "المحادثة اللي تطول بلا رد تتصعّد تلقائيًا، فما ينساها أحد."],
        ["صلاحيات حسب الدور", "حدّد وش يشوف كل موظف ووش يقدر يسوي."]
      ]
    },
    {
      id: "automation", title: "الرد الآلي والذكاء الاصطناعي", copy: "المتكرر يمشي لحاله، وفريقك يتفرغ للمهم.",
      items: [
        ["رد آلي بخطوات", "رحّب بالعميل واعرض له خيارات، ثم حوّله للشخص المناسب."],
        ["ساعات العمل", "حدد دوامك، ويوصل العميل رد واضح إذا راسلك خارجه."],
        ["مساعد للموظف", "يقترح الرد ويعيد صياغته ويصححه ويترجمه، ويلخص المحادثة الطويلة."],
        ["رد من قاعدة معرفتك", "أضف أسئلتك وأجوبتها، والمساعد يجاوب العميل منها هي فقط."],
        ["قواعد تلقائية", "مثال: إذا كتب العميل كلمة معينة، ينضاف وسم وتتحول المحادثة للفريق المناسب."],
        ["أقرب فرع", "يشارك العميل موقعه على واتساب، ويوصله أقرب فرع مع المسافة ورابط الخريطة."]
      ]
    },
    {
      id: "marketing", title: "التسويق والمبيعات", copy: "من أول إعلان إلى الطلب، تعرف وين وصل عميلك.",
      items: [
        ["حملات واتساب", "أرسل بقالب معتمد من ميتا، وتابع من وصلته الرسالة ومن قرأها ومن رد."],
        ["تقسيم العملاء", "كوّن مجموعات بالوسوم أو بتفاعلهم مع حملاتك، واختر من يستلم."],
        ["روابط الإعلانات", "رابط واتساب لكل إعلان، فتعرف من وين جاك العميل."],
        ["أحداث التحويل", "أرسل نتائج محادثاتك لمنصات الإعلانات عشان تتحسن حملاتك."],
        ["كتالوج واتساب", "منتجاتك وأسعارها جاهزة للطلب من داخل المحادثة."],
        ["متابعة بعد 24 ساعة", "ارجع لعميلك بقالب معتمد بعد ما تنتهي نافذة خدمة واتساب."]
      ]
    },
    {
      id: "stores", title: "ربط متجرك", copy: "الطلب والمحادثة في نفس الشاشة.",
      items: [
        ["إشعارات الطلب والشحن", "يوصل العميل تحديث على واتساب مع كل حالة تختارها."],
        ["السلات المتروكة", "ذكّر العميل بسلته برسالة واتساب حسب إعداداتك."],
        ["الطلب داخل المحادثة", "موظفك يشوف الطلب وشحنته وهو يرد، بدون ما يفتح المتجر."]
      ]
    },
    {
      id: "insights", title: "التقارير والربط البرمجي", copy: "تشوف وين التأخير ووين الفرصة بالأرقام.",
      items: [
        ["تقارير الأداء", "سرعة الرد وأداء الموظفين والفرق وتقييم العملاء، حسب الفترة اللي تختارها."],
        ["تحليل المحادثات", "الذكاء الاصطناعي يلخص المحادثات ويصنفها حسب الموضوع، ويوضح وش يحتاج تدخلك."],
        ["واجهة API وWebhooks", "اربط لنكلي بأنظمتك واستقبل الأحداث لحظة حدوثها."]
      ]
    }
  ],
  en: [
    {
      id: "inbox", title: "Inbox and team", copy: "Every message has one place and one owner.",
      items: [
        ["Shared inbox", "Messages from all your channels on one screen, with the customer's record and past conversations."],
        ["Conversation routing", "Assign a conversation to an employee or a team, and hand it over with its full context."],
        ["Statuses and tags", "Tell new, open and resolved apart, and organize conversations with tags that fit your work."],
        ["Quick replies", "Save the answers you repeat and send them in one click."],
        ["Escalation", "A conversation left too long without a reply is escalated automatically, so nobody forgets it."],
        ["Role-based permissions", "Decide what each employee can see and do."]
      ]
    },
    {
      id: "automation", title: "Auto-reply and AI", copy: "The repetitive part runs by itself, and your team handles what matters.",
      items: [
        ["Step-by-step auto-reply", "Greet the customer, offer choices, then hand them to the right person."],
        ["Business hours", "Set your working hours, and customers get a clear reply when they write outside them."],
        ["An assistant for your staff", "It suggests, rewrites, corrects and translates replies, and summarizes long conversations."],
        ["Answers from your knowledge base", "Add your questions and answers, and the assistant replies to customers only from them."],
        ["Automatic rules", "For example: when a customer writes a certain word, add a tag and move the conversation to a team."],
        ["Nearest branch", "The customer shares their location on WhatsApp and gets the nearest branch, its distance and a map link."]
      ]
    },
    {
      id: "marketing", title: "Marketing and sales", copy: "From the first ad to the order, know where each customer stands.",
      items: [
        ["WhatsApp campaigns", "Send with a Meta-approved template and follow who received, read and replied."],
        ["Customer segments", "Build groups by tags or campaign engagement, and choose who receives the message."],
        ["Ad links", "A WhatsApp link for each ad, so you know where the customer came from."],
        ["Conversion events", "Send your conversation results to ad platforms to improve your campaigns."],
        ["WhatsApp catalog", "Your products and prices, ready to order inside the conversation."],
        ["Follow-up after 24 hours", "Return to a customer with an approved template once WhatsApp's service window closes."]
      ]
    },
    {
      id: "stores", title: "Connect your store", copy: "The order and the conversation on the same screen.",
      items: [
        ["Order and shipping updates", "The customer gets a WhatsApp update for every status you choose."],
        ["Abandoned carts", "Remind the customer about their cart on WhatsApp, based on your settings."],
        ["The order inside the chat", "Your employee sees the order and its shipment while replying, without opening the store."]
      ]
    },
    {
      id: "insights", title: "Reports and integrations", copy: "See where the delays and the opportunities are, in numbers.",
      items: [
        ["Performance reports", "Response speed, employee and team performance and customer ratings, for the period you choose."],
        ["Conversation analysis", "AI summarizes conversations, groups them by topic and shows what needs you."],
        ["API and webhooks", "Connect Linkly to your systems and receive events as they happen."]
      ]
    }
  ]
};
