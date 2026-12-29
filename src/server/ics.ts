import { nameOf } from "../shared/touches.ts";
import type * as T from "../shared/types.ts";
import { addDays } from "../shared/dates.ts";

export interface CalendarItem {
  /** Stays the same for each export, so a calendar can replace the old entry. */
  id: string;
  day: string;
  title: string;
  details: string;
}

const escape = (text: string) => text.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");

/** A line can have at most 75 bytes. The next part starts with a space. */
function fold(line: string): string {
  const parts: string[] = [];
  let part = "";
  for (const character of line) {
    if (Buffer.byteLength(part + character) > 73) {
      parts.push(part);
      part = "";
    }
    part += character;
  }
  return [...parts, part].join("\r\n ");
}

/** A calendar file with one entry for the whole day for each item. */
export function toCalendarFile(items: CalendarItem[], now = new Date()): string {
  const date = (day: string) => day.replaceAll("-", "");
  const stamp = `${now.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Outreach planner//EN", "X-WR-CALNAME:Outreach planner",
    ...items.flatMap((i) => [
      "BEGIN:VEVENT", `UID:${i.id}@outreach-planner`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${date(i.day)}`, `DTEND;VALUE=DATE:${date(addDays(i.day, 1))}`,
      `SUMMARY:${escape(i.title)}`, `DESCRIPTION:${escape(i.details)}`, "TRANSP:TRANSPARENT", "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

interface Planned extends Pick<T.Message, "campaignId" | "touchId" | "channel" | "scheduledOn" | "purpose" | "id"> {
  campaign: string;
  batch: { id: string; name: string } | null;
  contact: Pick<T.Contact, "name"> | null;
  company: string | null;
}

/** One entry for each touch of a batch on one day, so that a batch of 40 people does not fill the calendar. */
export function calendarItems(messages: Planned[]): CalendarItem[] {
  const groups = Map.groupBy(messages, (m) => `${m.scheduledOn}-${m.batch?.id ?? m.id}-${m.touchId ?? "post"}`);
  return [...groups].map(([id, group]) => {
    const [first] = group as [Planned];
    const who = group.length === 1 ? (first.contact?.name ?? first.campaign) : `${group.length} people`;
    return {
      id, day: first.scheduledOn,
      title: `${nameOf(first)}: ${who}${first.batch ? ` (${first.campaign}, ${first.batch.name})` : ""}`,
      details: [first.purpose, ...group.flatMap((m) => (m.contact ? [`${m.contact.name}, ${m.company}`] : []))].join("\n"),
    };
  }).sort((a, b) => a.day.localeCompare(b.day));
}
