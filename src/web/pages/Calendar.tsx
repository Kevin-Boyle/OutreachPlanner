import { useState } from "react";
import { Link } from "react-router";
import { type MessageView, useData } from "../api.ts";
import { CHANNEL, Loading, Page, addDays, shortDay, useReference, weekday } from "../ui.tsx";

const WEEKS = 5;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

export function Calendar() {
  const { reference } = useReference();
  const thisWeek = addDays(reference.today, -((weekday(reference.today) + 6) % 7));
  const [start, setStart] = useState(thisWeek);
  const [filter, setFilter] = useState("");
  const { data, error } = useData<MessageView[]>(`/calendar?from=${start}&to=${addDays(start, WEEKS * 7 - 1)}`);
  if (!data) return <Loading error={error} />;
  const options = [...new Set(data.flatMap((m) => [m.campaign, m.company ?? ""]))].filter(Boolean).sort();
  const shown = data.filter((m) => !filter || m.campaign === filter || m.company === filter);
  return (
    <Page
      title="Calendar"
      lead={`${shortDay(start)} to ${shortDay(addDays(start, WEEKS * 7 - 3))}. No more than ${reference.settings.emailsPerDay} emails on one day.`}
      actions={
        <>
          <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All campaigns and companies</option>
            {options.map((o) => <option key={o}>{o}</option>)}
          </select>
          <button type="button" onClick={() => setStart(addDays(start, -28))}>Earlier</button>
          <button type="button" disabled={start === thisWeek} onClick={() => setStart(thisWeek)}>This week</button>
          <button type="button" onClick={() => setStart(addDays(start, 28))}>Later</button>
        </>
      }
    >
      <div className="calendar">
        {DAYS.map((d) => <b key={d} className="day-name">{d}</b>)}
        {Array.from({ length: WEEKS * 5 }, (_, i) => addDays(start, Math.floor(i / 5) * 7 + (i % 5))).map((day) => {
          const items = shown.filter((m) => m.scheduledOn === day);
          return (
            <div key={day} className={`day ${day === reference.today ? "today" : day < reference.today ? "past" : ""} ${items.length ? "" : "free"}`}>
              <time dateTime={day}>{shortDay(day)}</time>
              {items.map((m) => (
                <Link key={m.id} to={`/campaigns/${m.campaignId}?m=${m.id}`} className={`event ${m.status}`}>
                  <b>{m.contact?.name ?? m.campaign}</b>
                  <small>{CHANNEL[m.channel]}, {m.sequenceStatus === "paused" && m.status !== "sent" ? "paused" : m.status}</small>
                </Link>
              ))}
            </div>
          );
        })}
      </div>
    </Page>
  );
}
