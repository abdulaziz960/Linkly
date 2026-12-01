import type { Metadata } from "next";
import MeetingPage from "../../MeetingPage";
import { applyPageSeo } from "../../../lib/page-seo";

const baseMetadata: Metadata = {
  title: { absolute: "Book a meeting | Linkly" },
  description: "Book a meeting with the Linkly team: pick a day and time, see the platform and get your questions answered.",
  alternates: { canonical: "/en/meeting", languages: { "ar-SA": "/meeting", en: "/en/meeting", "x-default": "/meeting" } }
};

// The open times change with every booking.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return applyPageSeo("/en/meeting", baseMetadata);
}

export default function Page() {
  return <MeetingPage lang="en" />;
}
