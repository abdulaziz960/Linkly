import { sendMeetingBookedEmails, sendMeetingCancelledEmail, sendMeetingLinkEmail } from "./email";
import { createMeetEvent, deleteMeetEvent } from "./meeting-google";
import { meetingDateLabel, meetingTimeLabel } from "./meeting-schedule";
import { getMeeting, getMeetingSettings, setMeetingEvent, type Meeting } from "./meeting-store";

// What happens around a booking: its Google Meet room, and the emails.

// The visitor reads dates in their language; the team's email is Arabic.
const forEmail = (meeting: Meeting) => ({ ...meeting, dateLabel: meetingDateLabel(meeting.date, meeting.lang), timeLabel: meetingTimeLabel(meeting.time, meeting.lang) });

/** Gives the meeting its own Google Meet room if it has none. A failure leaves it without one: the team can try again. */
export async function ensureMeetingLink(meeting: Meeting): Promise<Meeting> {
  if (meeting.link) return meeting;
  try {
    const { durationMinutes } = await getMeetingSettings();
    const { eventId, link } = await createMeetEvent({ ...meeting, durationMinutes });
    // Someone else may have given it a room meanwhile; then this one is removed.
    if (!(await setMeetingEvent(meeting.id, eventId, link))) await deleteMeetEvent(eventId);
    return (await getMeeting(meeting.id)) ?? meeting;
  } catch (error) {
    console.error("[meetings] could not create the Meet link", { id: meeting.id, error });
    return meeting;
  }
}

export async function notifyMeetingBooked(booked: Meeting) {
  const meeting = await ensureMeetingLink(booked);
  try {
    return { ...(await sendMeetingBookedEmails(forEmail(meeting))), link: meeting.link };
  } catch (error) {
    console.error("[meetings] booking emails failed", { id: meeting.id, error });
    return { team: false, visitor: false, link: meeting.link };
  }
}

/** The team asks for the link to be made (if missing) and sent to the visitor. */
export async function sendMeetingLink(meeting: Meeting) {
  const ready = await ensureMeetingLink(meeting);
  if (!ready.link) return { meeting: ready, emailed: false };
  const emailed = await sendMeetingLinkEmail(forEmail(ready)).catch(() => false);
  return { meeting: ready, emailed };
}

export async function notifyMeetingCancelled(meeting: Meeting & { eventId: string }) {
  if (meeting.eventId) await deleteMeetEvent(meeting.eventId);
  try {
    return await sendMeetingCancelledEmail(forEmail(meeting));
  } catch (error) {
    console.error("[meetings] cancellation email failed", { id: meeting.id, error });
    return false;
  }
}
