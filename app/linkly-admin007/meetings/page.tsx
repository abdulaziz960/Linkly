import { getMeetingSettings, listMeetings } from "../../../lib/meeting-store";
import { riyadhDate } from "../../../lib/meeting-schedule";
import { getGoogleStatus } from "../../../lib/meeting-google";
import AdminPageHeader from "../AdminPageHeader";
import MeetingsAdminView from "./MeetingsAdminView";
import { guardPage } from "../guard";

export const dynamic = "force-dynamic";

// The date the list is split on; read outside render so the component stays pure.
const todayNow = () => riyadhDate(new Date());

export default async function AdminMeetingsPage({ searchParams }: { searchParams: Promise<{ google?: string }> }) {
  const denied = await guardPage("clients");
  if (denied) return denied;
  const [settings, meetings, google, { google: result }] = await Promise.all([getMeetingSettings(), listMeetings(), getGoogleStatus(), searchParams]);

  return (
    <>
      <AdminPageHeader
        eyebrow={["العملاء", "Clients"]}
        title={["مواعيد الاجتماعات", "Meetings"]}
        description={["المواعيد التي يحجزها الزوار من صفحة «احجز موعد اجتماع»، وإعدادات الأيام والأوقات وعدد المواعيد في اليوم. يصلك كل حجز على info@linklysa.io.", "Meetings visitors book from the booking page, and the days, times and daily maximum. Every booking is emailed to info@linklysa.io."]}
      />
      <MeetingsAdminView initialSettings={settings} initialMeetings={meetings} initialGoogle={google} googleResult={result ?? ""} today={todayNow()} />
    </>
  );
}

export const metadata = { title: "مواعيد الاجتماعات" };
