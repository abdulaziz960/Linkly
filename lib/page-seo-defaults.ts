/**
 * Complete SEO content for the fixed public pages. It fills every field the admin
 * panel shows (title, description, share title/description, canonical, share image)
 * until an admin saves something different for that field - a value saved from the
 * admin panel always wins (see lib/page-seo.ts).
 *
 * Rules the copy follows (checked by tests/page-seo-defaults.test.ts): titles stay
 * under ~60 characters and descriptions between 70 and 160 so search results do not
 * truncate them; no prices (they change from the admin panel); no promises the
 * product does not keep.
 */

const ORIGIN = "https://linklysa.io";
const SHARE_IMAGE = `${ORIGIN}/opengraph-image?v=3`;

export type PageSeoDefault = {
  metaTitle: string;
  metaDescription: string;
  ogTitle: string;
  ogDescription: string;
  canonicalUrl: string;
  ogImage: string;
};

function page(path: string, fields: Omit<PageSeoDefault, "canonicalUrl" | "ogImage">): PageSeoDefault {
  return { ...fields, canonicalUrl: path === "/" ? `${ORIGIN}/` : `${ORIGIN}${path}`, ogImage: SHARE_IMAGE };
}

export const DEFAULT_PAGE_SEO: Record<string, PageSeoDefault> = {
  "/": page("/", {
    metaTitle: "صندوق وارد موحّد لواتساب وإنستقرام وكل قنواتك | Linkly",
    metaDescription: "منصة سعودية تجمع محادثات واتساب وإنستقرام وفيسبوك وتيليجرام والبريد في صندوق واحد، مع توزيع المحادثات والأتمتة والتقارير. جرّب مجانًا 3 أيام.",
    ogTitle: "Linkly | كل محادثات عملائك في مكان واحد",
    ogDescription: "صندوق وارد موحّد لفريقك: توزيع للمحادثات، ردود آلية، حملات وتقارير. ابدأ تجربتك المجانية الآن."
  }),
  "/en": page("/en", {
    metaTitle: "Shared Inbox for WhatsApp, Instagram and More | Linkly",
    metaDescription: "Bring WhatsApp, Instagram, Facebook, Telegram and email into one shared inbox. Route conversations, automate replies and track your team. Free 3-day trial.",
    ogTitle: "Linkly | Every customer conversation in one place",
    ogDescription: "One shared inbox for your team: conversation routing, auto-replies, campaigns and reports. Start your free trial today."
  }),
  "/features": page("/features", {
    metaTitle: "مميزات Linkly | صندوق موحّد ورد آلي وحملات وتقارير",
    metaDescription: "تعرّف على مميزات لنكلي: توزيع المحادثات على الفريق، الرد الآلي ومساعد الذكاء الاصطناعي، حملات واتساب، ربط المتاجر، والتقارير.",
    ogTitle: "مميزات Linkly | كل ما يحتاجه فريق خدمة العملاء",
    ogDescription: "من توزيع المحادثات والرد الآلي إلى الحملات وربط المتاجر والتقارير، في مكان واحد."
  }),
  "/en/features": page("/en/features", {
    metaTitle: "Linkly Features | Inbox, Auto-Reply, Campaigns, Reports",
    metaDescription: "See what Linkly does: team conversation routing, auto-reply and an AI assistant, WhatsApp campaigns, store integrations and performance reports.",
    ogTitle: "Linkly features | Everything a customer team needs",
    ogDescription: "From routing and auto-reply to campaigns, store integrations and reports, in one place."
  }),
  "/how-it-works": page("/how-it-works", {
    metaTitle: "طريقة العمل: ابدأ مع Linkly في أربع خطوات",
    metaDescription: "كيف تبدأ مع لنكلي: أنشئ حسابك، اربط قنواتك، أضف فريقك وابدأ الرد. مع قائمة بما تجهزه قبل البدء وأدلة الربط حسب قناتك ونشاطك.",
    ogTitle: "كيف تبدأ مع Linkly؟",
    ogDescription: "أربع خطوات من إنشاء الحساب إلى أول رد، وما تحتاج تجهيزه قبلها."
  }),
  "/en/how-it-works": page("/en/how-it-works", {
    metaTitle: "How Linkly Works | Get Started in Four Steps",
    metaDescription: "How to start with Linkly: create your account, connect your channels, add your team and reply. Includes what to prepare first and guides for each channel.",
    ogTitle: "How do you start with Linkly?",
    ogDescription: "Four steps from creating your account to your first reply, and what to prepare before them."
  }),
  "/app": page("/app", {
    metaTitle: "تطبيق لنكلي لأندرويد | محادثات عملائك في جوالك",
    metaDescription: "حمّل تطبيق لنكلي من Google Play: تنبيه مع رسائل عملائك، وصندوق وارد موحّد لواتساب وإنستقرام وباقي قنواتك، وتقارير فريقك من الجوال.",
    ogTitle: "تطبيق لنكلي لأندرويد",
    ogDescription: "يراسلك عميلك فيوصلك تنبيه، وترد عليه من جوالك. متاح على Google Play."
  }),
  "/en/app": page("/en/app", {
    metaTitle: "Linkly for Android | Customer Chats on Your Phone",
    metaDescription: "Get the Linkly app on Google Play: a notification when customers write, one inbox for WhatsApp, Instagram and your other channels, and team reports.",
    ogTitle: "Linkly for Android",
    ogDescription: "A customer writes, your phone tells you, and you reply from there. On Google Play."
  }),
  "/solutions": page("/solutions", {
    metaTitle: "حلول Linkly | أدلة واتساب وإنستقرام وسلة لفريقك",
    metaDescription: "أدلة عملية حسب قناتك ونشاطك: صندوق واحد لفريق خدمة العملاء، وإنستقرام، وسلة وزد، والحملات، والرد الآلي، والمطاعم والعيادات.",
    ogTitle: "حلول Linkly | أدلة عملية حسب قناتك ونشاطك",
    ogDescription: "اختر دليل قناتك أو نشاطك وراجع ما تجهزه وتختبره قبل أن تبدأ تجربتك المجانية."
  }),
  "/en/solutions": page("/en/solutions", {
    metaTitle: "Linkly solutions | WhatsApp and Instagram guides for teams",
    metaDescription: "Practical guides by channel and business: a shared support inbox, Instagram, Salla and Zid, campaigns, auto replies, restaurants and clinics.",
    ogTitle: "Linkly solutions | Practical guides by channel and business",
    ogDescription: "Pick the guide for your channel or business and review what to set up and test before you start your free trial."
  }),
  "/faq": page("/faq", {
    metaTitle: "الأسئلة الشائعة: واتساب والباقات والأمان | Linkly",
    metaDescription: "إجابات واضحة عن ربط واتساب وإنستقرام، الباقات والاشتراك ورسوم Meta، الأمان وحماية البيانات، وواجهة البرمجة للمطورين، قبل أن تبدأ تجربتك المجانية.",
    ogTitle: "الأسئلة الشائعة عن Linkly",
    ogDescription: "كل ما تحتاج معرفته عن ربط القنوات والباقات والأمان قبل أن تبدأ."
  }),
  "/en/faq": page("/en/faq", {
    metaTitle: "Linkly FAQ | WhatsApp, Plans, Fees and Security",
    metaDescription: "Answers to the most common questions about Linkly: connecting WhatsApp and Instagram, plans and billing, security and data protection, and the developer API.",
    ogTitle: "Linkly frequently asked questions",
    ogDescription: "Everything you need to know about connecting channels, plans and security before you start."
  }),
  "/blog": page("/blog", {
    metaTitle: "مدونة Linkly | أدلة لفرق خدمة العملاء والمبيعات",
    metaDescription: "أدلة عملية لفرق خدمة العملاء والمبيعات: تنظيم محادثات واتساب، تسريع الرد على العملاء، وتحسين تجربتهم، من فريق Linkly في السعودية.",
    ogTitle: "مدونة Linkly",
    ogDescription: "أدلة عملية لفرق خدمة العملاء والمبيعات: من تنظيم المحادثات إلى تحسين سرعة الرد."
  }),
  "/en/blog": page("/en/blog", {
    metaTitle: "Linkly Blog | Guides for customer service and sales teams",
    metaDescription: "Practical guides for customer service and sales teams: organizing WhatsApp conversations, replying faster and improving the customer experience.",
    ogTitle: "The Linkly blog",
    ogDescription: "Practical guides for customer service and sales teams, from organizing conversations to replying faster."
  }),
  "/contact": page("/contact", {
    metaTitle: "تواصل مع Linkly | المبيعات والدعم الفني",
    metaDescription: "تواصل مع فريق Linkly للمبيعات والدعم الفني، واحصل على مساعدة في تجهيز قنوات خدمة عملائك وربط واتساب وإنستقرام وبدء تجربتك المجانية.",
    ogTitle: "تواصل مع فريق Linkly",
    ogDescription: "فريق المبيعات والدعم جاهز لمساعدتك في تجهيز قنوات خدمة عملائك."
  }),
  "/en/contact": page("/en/contact", {
    metaTitle: "Contact Linkly | Sales and Technical Support",
    metaDescription: "Contact the Linkly team for sales and technical support, and for help setting up your customer service channels, including WhatsApp and Instagram.",
    ogTitle: "Contact the Linkly team",
    ogDescription: "Our sales and support team is ready to help you set up your customer service channels."
  }),
  "/meeting": page("/meeting", {
    metaTitle: "احجز موعد اجتماع | Linkly",
    metaDescription: "احجز موعد اجتماع مع فريق Linkly: اختر اليوم والوقت المناسب من التقويم، ويصلك رابط الاجتماع على بريدك، ونعرّفك على المنصة ونجيب على أسئلتك.",
    ogTitle: "احجز موعد اجتماع مع فريق Linkly",
    ogDescription: "اختر اليوم والوقت المناسب، ويصلك رابط الاجتماع على بريدك."
  }),
  "/en/meeting": page("/en/meeting", {
    metaTitle: "Book a meeting | Linkly",
    metaDescription: "Book a meeting with the Linkly team: pick a day and time from the calendar, get the meeting link by email, see the platform and ask your questions.",
    ogTitle: "Book a meeting with the Linkly team",
    ogDescription: "Pick a day and time that suit you and get the meeting link by email."
  }),
  "/terms": page("/terms", {
    metaTitle: "شروط الاستخدام | Linkly",
    metaDescription: "شروط استخدام منصة Linkly لإدارة محادثات العملاء: الاستخدام المقبول، ربط القنوات، الحسابات والاشتراكات، والتعامل مع البيانات.",
    ogTitle: "شروط استخدام Linkly",
    ogDescription: "الشروط التي تحكم استخدام منصة Linkly: الحسابات، القنوات، والبيانات."
  }),
  "/en/terms": page("/en/terms", {
    metaTitle: "Terms of Service | Linkly",
    metaDescription: "The terms governing use of the Linkly customer communication platform: acceptable use, channel connections, accounts and subscriptions, and data handling.",
    ogTitle: "Linkly terms of service",
    ogDescription: "The terms that govern use of the Linkly platform: accounts, channels and data."
  }),
  "/privacy": page("/privacy", {
    metaTitle: "سياسة الخصوصية | Linkly",
    metaDescription: "كيف تجمع Linkly بياناتك وتستخدمها وتحميها: البيانات التي نعالجها، ملفات تعريف الارتباط، ومدة الاحتفاظ بها وحقوقك في التحكم بها.",
    ogTitle: "سياسة الخصوصية في Linkly",
    ogDescription: "كيف نجمع بياناتك ونستخدمها ونحميها، وما هي حقوقك."
  }),
  "/en/privacy": page("/en/privacy", {
    metaTitle: "Privacy Policy | Linkly",
    metaDescription: "How Linkly collects, uses and protects your data: what we process, cookies, how long we keep it, and your rights to control it.",
    ogTitle: "Linkly privacy policy",
    ogDescription: "How we collect, use and protect your data, and what rights you have."
  }),
  "/data-deletion": page("/data-deletion", {
    metaTitle: "حذف البيانات | Linkly",
    metaDescription: "كيف تطلب حذف بياناتك من Linkly، بما فيها البيانات المرتبطة بحسابات واتساب وفيسبوك وإنستقرام، وماذا يحدث بعد تقديم الطلب.",
    ogTitle: "طلب حذف البيانات من Linkly",
    ogDescription: "خطوات طلب حذف بياناتك وما يحدث بعد تقديم الطلب."
  }),
  "/en/data-deletion": page("/en/data-deletion", {
    metaTitle: "Data deletion | Linkly",
    metaDescription: "How to request deletion of your data from Linkly, including data tied to WhatsApp, Facebook and Instagram accounts, and what happens after you submit a request.",
    ogTitle: "Request data deletion from Linkly",
    ogDescription: "The steps to request deletion of your data and what happens afterwards."
  })
};
