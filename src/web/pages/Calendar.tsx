import { useState } from "react";
import { Link } from "react-router";
import { isUnwritten, nameOf } from "../../shared/touches.ts";
import type * as T from "../../shared/types.ts";
import { type CalendarView, type MessageView, call, useData } from "../api.ts";
import { Dialog, Field, Loading, Page, RolePicker, addDays, plural, shortDay, useAction, useIndustryPath, useReference, weekday } from "../ui.tsx";

const WEEKS = 5;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

export function Calendar() {
  const { reference } = useReference();
  const thisWeek = addDays(reference.today, -((weekday(reference.today) + 6) % 7));
  const [start, setStart] = useState(thisWeek);
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<"add" | T.Conference | null>(null);
  const { data, error, reload } = useData<CalendarView>(useIndustryPath(`/calendar?from=${start}&to=${addDays(start, WEEKS * 7 - 1)}`));
  if (!data) return <Loading error={error} />;
  const options = [...new Set(data.messages.flatMap((m) => [m.campaign, m.company ?? ""]))].filter(Boolean).sort();
  const starts = data.batches.filter((b) => !filter || b.campaign === filter);
  const shown = data.messages.filter((m) => !filter || m.campaign === filter || m.company === filter);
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
          <a className="button" href="/api/calendar.ics" title="A file for Google Calendar, Outlook or Apple Calendar">Export to my calendar</a>
          <button type="button" onClick={() => setOpen("add")}>Add conference</button>
          <button type="button" onClick={() => setStart(addDays(start, -28))}>Earlier</button>
          <button type="button" disabled={start === thisWeek} onClick={() => setStart(thisWeek)}>This week</button>
          <button type="button" onClick={() => setStart(addDays(start, 28))}>Later</button>
        </>
      }
    >
      <div className="calendar">
        {DAYS.map((d) => <b key={d} className="day-name">{d}</b>)}
        {Array.from({ length: WEEKS * 5 }, (_, i) => addDays(start, Math.floor(i / 5) * 7 + (i % 5))).map((day) => {
          // A conference on a weekend appears on the Friday before it.
          const conferences = data.conferences.filter((c) => c.startsOn <= (weekday(day) === 5 ? addDays(day, 2) : day) && c.endsOn >= day);
          const items = shown.filter((m) => m.scheduledOn === day);
          return (
            <div key={day} className={`day ${day === reference.today ? "today" : day < reference.today ? "past" : ""} ${items.length + conferences.length + starts.filter((b) => b.startsOn === day).length ? "" : "free"}`}>
              <time dateTime={day}>{shortDay(day)}</time>
              {conferences.map((c) => <button key={c.id} type="button" className="conference" onClick={() => setOpen(c)}>{c.name}{c.startsOn > day && `, from ${shortDay(c.startsOn)}`}</button>)}
              {starts.filter((b) => b.startsOn === day).map((b) => <Link key={b.id} className="batch-start" to={`/campaigns/${b.campaignId}?tab=batches`}>{b.name} {b.hasStarted || day < reference.today ? "started" : "starts"}<small>{b.campaign}, {plural(b.people, "person", "people")}</small></Link>)}
              {[...Map.groupBy(items, (m) => (m.batch ? `${m.batch.id}/${m.touchId}` : m.id))].map(([key, group]) => (group.length > MAX_SINGLE
                ? <Group key={key} messages={group} />
                : group.map((m) => <Event key={m.id} message={m} />)))}
            </div>
          );
        })}
      </div>
      {open === "add" && <AddConference onClose={() => setOpen(null)} onDone={async () => { setOpen(null); await reload(); }} />}
      {open && open !== "add" && <ShowConference conference={open} onClose={() => setOpen(null)} onDone={async () => { setOpen(null); await reload(); }} />}
    </Page>
  );
}

const MAX_SINGLE = 2;
const stateOf = (m: MessageView) => (m.sequenceStatus === "paused" && m.status !== "sent" ? "paused" : isUnwritten(m) ? "no text yet" : { draft: "to review", approved: "ready", sending: "not certain", sent: "done", cancelled: "cancelled" }[m.status]);

function Event({ message: m }: { message: MessageView }) {
  return (
    <Link to={`/campaigns/${m.campaignId}?m=${m.id}`} className={`event ${isUnwritten(m) ? "planned" : m.status}`}>
      <b>{m.contact?.name ?? m.campaign}</b>
      <small>{nameOf(m)}, {stateOf(m)}</small>
    </Link>
  );
}

/** One touch of one batch on one day. The names open with a click, so a large batch does not hide the rest of the week. */
function Group({ messages }: { messages: MessageView[] }) {
  const [first] = messages as [MessageView];
  const states = [...Map.groupBy(messages, stateOf)].map(([state, list]) => `${list.length} ${state}`);
  const isDone = messages.every((m) => m.status === "sent");
  return (
    <details className={`event group ${isDone ? "sent" : messages.every((m) => m.status === "approved" || m.status === "sent") ? "approved" : "draft"}`}>
      <summary><b>{nameOf(first)}: {messages.length} people</b><small>{first.campaign}, {first.batch?.name}</small><small>{states.join(", ")}</small></summary>
      <ul>{messages.map((m) => <li key={m.id}><Link to={`/campaigns/${m.campaignId}?m=${m.id}`}>{m.contact?.name}</Link></li>)}</ul>
    </details>
  );
}

interface ConferenceProps { onClose: () => void; onDone: () => Promise<void> }

function AddConference({ onClose, onDone }: ConferenceProps) {
  const { reference } = useReference();
  const { busy, run } = useAction();
  const [form, setForm] = useState({ name: "", startsOn: "", endsOn: "", place: "", url: "", personaIds: [] as string[] });
  const input = (key: "name" | "startsOn" | "endsOn" | "place" | "url") => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  return (
    <Dialog title="Add conference" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run("add", async () => { await call("POST", "/conferences", form); await onDone(); return "Conference added."; }); }}>
        <Field label="Name"><input required {...input("name")} /></Field>
        <div className="pair">
          <Field label="First day"><input type="date" required {...input("startsOn")} /></Field>
          <Field label="Last day"><input type="date" required min={form.startsOn} {...input("endsOn")} /></Field>
        </div>
        <Field label="Place" hint="Optional"><input {...input("place")} /></Field>
        <Field label="Link" hint="Optional"><input type="url" {...input("url")} /></Field>
        <RolePicker label="Roles that attend" value={form.personaIds} onChange={(personaIds) => setForm({ ...form, personaIds })} />
        <button className="primary" disabled={busy !== null}>Add conference</button>
      </form>
    </Dialog>
  );
}

function ShowConference({ conference: c, onClose, onDone }: ConferenceProps & { conference: T.Conference }) {
  const { reference } = useReference();
  const { busy, run } = useAction();
  const roles = reference.personas.filter((p) => c.personaIds.includes(p.id)).map((p) => p.name);
  return (
    <Dialog title={c.name} onClose={onClose}>
      <p>{shortDay(c.startsOn)} to {shortDay(c.endsOn)}{c.place && `, ${c.place}`}</p>
      {roles.length > 0 && <p>{roles.join(", ")}</p>}
      <div className="row">
        {c.url && <a className="button" href={c.url} target="_blank" rel="noreferrer">Open website</a>}
        <button type="button" className="quiet danger" disabled={busy !== null} onClick={() => run("remove", async () => { await call("DELETE", `/conferences/${c.id}`); await onDone(); })}>Remove</button>
      </div>
    </Dialog>
  );
}
