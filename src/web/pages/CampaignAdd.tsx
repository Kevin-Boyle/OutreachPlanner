import { useMemo, useState } from "react";
import { addWeekdays, onWeekday } from "../../shared/dates.ts";
import type * as T from "../../shared/types.ts";
import { type Candidate, call, useData } from "../api.ts";
import { Empty, Field, Loading, dayName, plural, useAction, useReference } from "../ui.tsx";

interface Props { campaign: T.Campaign; onCancel: () => void; onDone: (sequenceIds: string[]) => Promise<void> }
interface Result { batches: T.Batch[]; sequenceIds: string[]; skipped: { name: string; reason: string }[] }

export function AddPeople({ campaign, onCancel, onDone }: Props) {
  const { data, error } = useData<Candidate[]>(`/campaigns/${campaign.id}/candidates`);
  const { reference, industryId } = useReference();
  const { busy, run } = useAction();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [showOthers, setShowOthers] = useState(false);
  const [plan, setPlan] = useState({ startsOn: addWeekdays(reference.today, 1), size: "10", gap: "5" });
  const [skipped, setSkipped] = useState<{ result: Result } | null>(null);
  const wanted = query.trim().toLowerCase();
  const { shown, held, others } = useMemo(() => {
    const found = (data ?? []).filter((c) => (!industryId || c.company.industryId === industryId || inside(reference.industries, c.company.industryId, industryId))
      && [c.contact.name, c.contact.title, c.company.name, c.persona?.name ?? ""].some((v) => v.toLowerCase().includes(wanted)));
    const free = found.filter((c) => !c.hold);
    return {
      // Research on the company is the better reason, so those people come first.
      shown: free.filter((c) => showOthers || c.basis !== "other").sort((a, b) => ORDER[a.basis] - ORDER[b.basis]),
      held: found.filter((c) => c.hold && c.basis !== "other"), others: free.filter((c) => c.basis === "other").length,
    };
  }, [data, wanted, showOthers, industryId, reference.industries]);
  if (!data) return <Loading error={error} />;

  const toggle = (id: string) => setChosen((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  const first = (count: number) => setChosen(new Set(shown.slice(0, count).map((c) => c.contact.id)));
  const size = Math.max(1, Number(plan.size) || 1);
  const gap = Math.max(0, Number(plan.gap) || 0);
  const lastDay = Math.max(0, ...campaign.touches.filter((t) => !t.removed).map((t) => t.day));
  const batches = Array.from({ length: Math.ceil(chosen.size / size) }, (_, i) => {
    const starts = addWeekdays(onWeekday(plan.startsOn), i * gap);
    return { starts, ends: addWeekdays(starts, lastDay), people: Math.min(size, chosen.size - i * size) };
  });
  const add = () => run("add", async () => {
    // The list order decides who starts first.
    const contactIds = data.filter((c) => chosen.has(c.contact.id)).sort((a, b) => shown.indexOf(a) - shown.indexOf(b)).map((c) => c.contact.id);
    const result = await call<Result>("POST", `/campaigns/${campaign.id}/batches`, { contactIds, startsOn: plan.startsOn, size, gap });
    if (result.skipped.length > 0) setSkipped({ result });
    else await onDone(result.sequenceIds);
  });

  if (skipped) {
    const { result } = skipped;
    return (
      <div className="stack">
        <section>
          <h2>{result.sequenceIds.length ? `${plural(result.sequenceIds.length, "person was", "people were")} added, and ${result.skipped.length} could not be` : "Nobody could be added"}</h2>
          <ul className="list">{result.skipped.map((s) => <li key={s.name}><b>{s.name}</b><span>{s.reason}</span></li>)}</ul>
        </section>
        <div><button type="button" className="primary" onClick={() => onDone(result.sequenceIds)}>{result.sequenceIds.length ? "Continue and write the drafts" : "Back to the campaign"}</button></div>
      </div>
    );
  }
  return (
    <div className="columns add-people">
      <section>
        <div className="row between">
          <h2>Choose people</h2>
          <div className="row">
            {[10, 25].filter((n) => n < shown.length).map((n) => <button key={n} type="button" className="quiet" onClick={() => first(n)}>First {n}</button>)}
            {shown.length > 0 && <button type="button" className="quiet" onClick={() => first(shown.length)}>All {shown.length}</button>}
            {chosen.size > 0 && <button type="button" className="quiet" onClick={() => setChosen(new Set())}>None</button>}
          </div>
        </div>
        <input type="search" className="search" aria-label="Search people" placeholder="Name, title, company or persona" value={query} onChange={(e) => setQuery(e.target.value)} />
        {shown.length === 0 && <Empty>Nobody is ready for this offering. Import people, or link their titles to a persona.</Empty>}
        <ul className="pick">
          {shown.map((c) => (
            <li key={c.contact.id}>
              <label>
                <input type="checkbox" checked={chosen.has(c.contact.id)} onChange={() => toggle(c.contact.id)} />
                <b className="score">{c.score}</b>
                <span><b>{c.contact.name}</b><small>{c.contact.title}, {c.company.name}</small></span>
                <small className={c.basis}>{BASIS[c.basis]}{!c.contact.email && ". No email address"}</small>
              </label>
            </li>
          ))}
        </ul>
        {others > 0 && <button type="button" className="quiet" onClick={() => setShowOthers(!showOthers)}>{showOthers ? "Hide" : "Show"} {plural(others, "person", "people")} with a role that this offering is not for</button>}
        {held.length > 0 && (
          <details>
            <summary>{plural(held.length, "person", "people")} you cannot add now</summary>
            <ul className="list">{held.map((c) => <li key={c.contact.id}><b>{c.contact.name}</b><span>{c.hold}</span></li>)}</ul>
          </details>
        )}
      </section>
      <form className="panel sticky" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <h2>Divide them into batches</h2>
        <Field label="First batch starts"><input type="date" required min={reference.today} value={plan.startsOn} onChange={(e) => setPlan({ ...plan, startsOn: e.target.value })} /></Field>
        <div className="pair">
          <Field label="People in a batch"><input type="number" required min={1} max={1000} value={plan.size} onChange={(e) => setPlan({ ...plan, size: e.target.value })} /></Field>
          <Field label="Weekdays between batches" hint="5 is one week"><input type="number" required min={0} max={250} value={plan.gap} onChange={(e) => setPlan({ ...plan, gap: e.target.value })} /></Field>
        </div>
        {batches.length > 0 && (
          <ol className="preview">
            {batches.slice(0, 6).map((b) => <li key={b.starts + b.people}><b>{dayName(b.starts)}</b><span>{plural(b.people, "person", "people")}</span><small>last touch {dayName(b.ends)}</small></li>)}
            {batches.length > 6 && <li><small>and {batches.length - 6} more, until {dayName(batches.at(-1)!.ends)}</small></li>}
          </ol>
        )}
        <small>No more than {reference.settings.emailsPerDay} emails go on one day, and colleagues at one company start on different days. Some dates can be a little later.</small>
        <div className="row">
          <button className="primary" disabled={busy !== null || chosen.size === 0}>{chosen.size === 0 ? "Choose people first" : `Add ${plural(chosen.size, "person", "people")} in ${plural(batches.length, "batch", "batches")}`}</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

const ORDER = { research: 0, role: 1, other: 2 };
const BASIS = { research: "Research supports this", role: "The role fits. No research yet", other: "Another role" };

function inside(industries: T.Industry[], id: string, outer: string): boolean {
  const parent = industries.find((i) => i.id === id)?.parentId;
  return parent ? parent === outer || inside(industries, parent, outer) : false;
}
