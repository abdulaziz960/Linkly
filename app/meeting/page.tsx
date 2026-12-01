import type { Metadata } from "next";
import MeetingPage from "../MeetingPage";
import { applyPageSeo } from "../../lib/page-seo";

const baseMetadata: Metadata = {
  title: "احجز موعد اجتماع",
  description: "احجز موعد اجتماع مع فريق Linkly: اختر اليوم والوقت المناسب، ونعرّفك على المنصة ونجيب على أسئلتك.",
  alternates: { canonical: "/meeting", languages: { "ar-SA": "/meeting", en: "/en/meeting", "x-default": "/meeting" } }
};

// The open times change with every booking.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return applyPageSeo("/meeting", baseMetadata);
}

export default function Page() {
  return <MeetingPage lang="ar" />;
}
