import { Fragment, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { STATES, stateOf } from "../../shared/places.ts";
import type * as T from "../../shared/types.ts";
import { type Account, type CampaignRow, call, useData } from "../api.ts";
import { Dialog, Empty, Factors, Field, Loading, Page, fullDay, plural, useAction, useIndustryPath, useReference } from "../ui.tsx";

export function People() {
  const { data, error, reload } = useData<T.Ranked[]>(useIndustryPath("/people"));
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<"add" | "import" | null>(null);
  if (!data) return <Loading error={error} />;
  const query = params.get("q") ?? "";
  const wanted = query.toLowerCase();
  const people = data.filter((r) => [r.contact.name, r.contact.title, r.company.name, placeWords(r.contact.location || r.company.location)].some((v) => v.toLowerCase().includes(wanted)));
  return (
    <Page
      title="People"
      lead="Highest score first. People you must not contact now are at the end, whatever their score."
      actions={<><button type="button" onClick={() => setOpen("import")}>Import a CSV file</button><button type="button" className="primary" onClick={() => setOpen("add")}>Add person</button></>}
    >
      <input type="search" className="search" aria-label="Search people" placeholder="Name, title, company or place" value={query} onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })} />
      {people.length ? <PeopleTable key={people.length === 1 ? people[0]!.contact.id : "all"} people={people} reload={reload} /> : <Empty>Nobody matches this search.</Empty>}
      {open === "add" && <AddPerson onClose={() => setOpen(null)} onAdded={reload} />}
      {open === "import" && <ImportPeople onClose={() => setOpen(null)} onAdded={reload} />}
    </Page>
  );
}

export function PeopleTable({ people, reload }: { people: T.Ranked[]; reload: () => Promise<void> }) {
  const [openId, setOpenId] = useState(people.length === 1 ? people[0]!.contact.id : null);
  return (
    <div className="scroll">
      <table className="people">
        <thead><tr><th>Score</th><th>Person</th><th>Location</th><th>Best offering</th><th>Reason to write now</th><th><span className="hidden">Details</span></th></tr></thead>
        <tbody>
          {people.map((r) => {
            const { contact } = r;
            const isOpen = openId === contact.id;
            return (
              <Fragment key={contact.id}>
                <tr className={r.hold ? "held" : ""}>
                  <td><b className="score">{r.score}</b></td>
                  <td><b>{contact.name}</b><small>{contact.title}, <Link to={`/companies/${r.company.id}`}>{r.company.name}</Link></small></td>
                  <td><Place own={contact.location} company={r.company.location} /></td>
                  <td>{r.offering?.name ?? <span className="muted">None</span>}</td>
                  <td>{r.hold ? <span className="hold">{r.hold}</span> : (r.signal?.title ?? <span className="muted">No recent event</span>)}</td>
                  <td><button type="button" className="quiet" aria-expanded={isOpen} onClick={() => setOpenId(isOpen ? null : contact.id)}>{isOpen ? "Hide" : "Details"}</button></td>
                </tr>
                {isOpen && <tr className="details"><td colSpan={6}><Details ranked={r} reload={reload} /></td></tr>}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const placeWords = (place: string) => `${place} ${STATES[stateOf(place) ?? ""]?.[0] ?? ""}`;

/** If the person's own location is not known, this shows where the company is, and says so. */
export function Place({ own, company }: { own: string; company: string }) {
  if (own) return own;
  return company ? <span className="muted">{company}<small>Company location</small></span> : <span className="muted">Not known</span>;
}

function Details({ ranked: r, reload }: { ranked: T.Ranked; reload: () => Promise<void> }) {
  const { reference } = useReference();
  const { busy, run } = useAction();
  const { contact } = r;
  const save = (patch: Partial<T.Contact>) => run("save", async () => { await call("PATCH", `/people/${contact.id}`, patch); await reload(); });
  return (
    <div className="columns">
      <div>
        <Factors factors={r.factors} />
        {!r.hold && r.offering && <AddToCampaign ranked={r} />}
        <Conferences personaId={contact.personaId} />
      </div>
      <div className="form">
        <Field label="Persona">
          <select value={contact.personaId ?? ""} disabled={busy !== null} onChange={(e) => save({ personaId: e.target.value || null })}>
            <option value="">Not linked</option>
            {reference.personas.filter((p) => p.industryId === r.company.industryId && (!p.archived || p.id === contact.personaId)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Relationship">
          <select value={contact.relationship} disabled={busy !== null} onChange={(e) => save({ relationship: e.target.value as T.Relationship })}>
            <option value="none">None</option><option value="shared connection">Shared connection</option><option value="prior contact">Prior contact</option><option value="past client">Past client</option>
          </select>
        </Field>
        <Field label="Email"><input type="email" key={contact.email} defaultValue={contact.email} onBlur={(e) => e.target.value !== contact.email && save({ email: e.target.value, emailVerified: false })} /></Field>
        <Field label="Location" hint={contact.location || !r.company.location ? "City and state" : `Not known. The company is in ${r.company.location}`}><input key={contact.location} defaultValue={contact.location} onBlur={(e) => e.target.value.trim() !== contact.location && save({ location: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={contact.emailVerified} disabled={!contact.email || busy !== null} onChange={(e) => save({ emailVerified: e.target.checked })} />I checked this address</label>
        <Field label="Notes" hint="For example, where this person is active online"><textarea rows={2} key={contact.notes} defaultValue={contact.notes} onBlur={(e) => e.target.value.trim() !== contact.notes && save({ notes: e.target.value })} /></Field>
        <small>
          From: {contact.origin}. {contact.lastContactedOn ? `Last contact ${fullDay(contact.lastContactedOn)}.` : "Never contacted."}
          {/^https:\/\//.test(contact.linkedin) && <> <a href={contact.linkedin} target="_blank" rel="noreferrer">LinkedIn profile</a></>}
        </small>
        {contact.optedOut ? <p className="block">This person asked you to stop.</p> : (
          <button type="button" className="quiet danger" disabled={busy !== null} onClick={() => confirm(`Stop all contact with ${contact.name}? This cannot be undone here.`) && save({ optedOut: true })}>Never contact this person</button>
        )}
      </div>
    </div>
  );
}

/** Shows the next events where a person with this role is likely to be. */
function Conferences({ personaId }: { personaId: string | null }) {
  const { reference } = useReference();
  const { data } = useData<T.Conference[]>("/conferences");
  const next = data?.filter((c) => c.endsOn >= reference.today && personaId && c.personaIds.includes(personaId)) ?? [];
  if (next.length === 0) return null;
  return (
    <div className="add-to">
      <h3>Conferences for this role</h3>
      <ul className="plain">{next.map((c) => <li key={c.id}>{c.name}<small>{fullDay(c.startsOn)}{c.place && `, ${c.place}`}</small></li>)}</ul>
    </div>
  );
}

function AddToCampaign({ ranked }: { ranked: T.Ranked }) {
  const { data } = useData<CampaignRow[]>("/campaigns");
  const { busy, run } = useAction();
  const { reloadReference } = useReference();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const fitting = data?.filter((c) => c.offeringId === ranked.match?.offeringId) ?? [];
  const add = (campaignId: string) =>
    run(campaignId, async () => {
      const sequence = await call<T.Sequence>("POST", `/campaigns/${campaignId}/people`, { contactId: ranked.contact.id });
      await reloadReference();
      navigate(`/campaigns/${campaignId}?s=${sequence.id}`);
    });
  if (busy) return <p className="muted">Writing four drafts for {ranked.contact.name}</p>;
  return (
    <div className="add-to">
      <h3>Write to {ranked.contact.name}</h3>
      {fitting.map((c) => <button key={c.id} type="button" onClick={() => add(c.id)}>Add to {c.name}</button>)}
      <form className="row" onSubmit={(e) => { e.preventDefault(); run("new", async () => { const c = await call<T.Campaign>("POST", "/campaigns", { name, offeringId: ranked.match!.offeringId }); await add(c.id); }); }}>
        <input required aria-label="New campaign name" placeholder="New campaign name" value={name} onChange={(e) => setName(e.target.value)} />
        <button>Create and add</button>
      </form>
    </div>
  );
}

interface PersonForm { companyId?: string; onClose: () => void; onAdded: () => Promise<void> }

export function AddPerson({ companyId, onClose, onAdded }: PersonForm) {
  const { data: companies } = useData<Account[]>("/companies");
  const { busy, run } = useAction();
  const [form, setForm] = useState({ name: "", title: "", email: "", linkedin: "", location: "", companyId: companyId ?? "" });
  const input = (key: "name" | "title" | "email" | "linkedin" | "location") => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  return (
    <Dialog title="Add person" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run("add", async () => { const c = await call<T.Contact>("POST", "/people", form); await onAdded(); onClose(); return c.personaId ? `${c.name} added.` : `${c.name} added. Link the title to a role in Details.`; }); }}>
        {!companyId && (
          <Field label="Company">
            <select required value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
              <option value="">Choose</option>
              {companies?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Name"><input required {...input("name")} /></Field>
        <Field label="Title" hint="The planner uses the title to find the role"><input required {...input("title")} /></Field>
        <Field label="Email" hint="Optional"><input type="email" {...input("email")} /></Field>
        <Field label="Location" hint="Optional. City and state"><input {...input("location")} /></Field>
        <Field label="LinkedIn profile" hint="Optional"><input type="url" {...input("linkedin")} /></Field>
        <button className="primary" disabled={busy !== null}>Add person</button>
      </form>
    </Dialog>
  );
}

export function ImportPeople({ companyId, onClose, onAdded }: PersonForm) {
  const { busy, run } = useAction();
  const [result, setResult] = useState<{ added: number; skipped: { row: number; reason: string }[] } | null>(null);
  return (
    <Dialog title="Import a CSV file" onClose={onClose}>
      <p>The file needs a name and a title{companyId ? "" : ", and a company that is already in your list"}. Email, LinkedIn, location (or city and state) and "do not contact" columns are optional.</p>
      <Field label="File">
        <input type="file" accept=".csv,text/csv" disabled={busy !== null} onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) run("import", async () => { setResult(await call("POST", "/people/import", { csv: await file.text(), companyId })); await onAdded(); });
        }} />
      </Field>
      {result && (
        <div aria-live="polite">
          <p><b>{plural(result.added, "person", "people")} added.</b> {result.skipped.length > 0 && `${plural(result.skipped.length, "row")} left out:`}</p>
          <ul className="plain">{result.skipped.map((s) => <li key={s.row}><small>Row {s.row}: {s.reason}</small></li>)}</ul>
        </div>
      )}
    </Dialog>
  );
}
