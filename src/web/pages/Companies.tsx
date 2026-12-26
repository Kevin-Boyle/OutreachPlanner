import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { leaves, tree, within } from "../../shared/catalog.ts";
import { STATES, stateOf } from "../../shared/places.ts";
import type * as T from "../../shared/types.ts";
import { type CompanyRow, call, useData } from "../api.ts";
import { Dialog, Empty, Field, IndustryOptions, Loading, Page, fullDay, plural, useAction, useIndustryPath, useReference } from "../ui.tsx";
import { Place } from "./People.tsx";

export function Companies() {
  const { data, error } = useData<CompanyRow[]>(useIndustryPath("/companies"));
  const { reference } = useReference();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  if (!data) return <Loading error={error} />;
  const isMap = params.get("view") === "map";
  const groups = tree(reference.industries).map(({ industry }) => ({ industry, rows: data.filter((c) => c.industryId === industry.id) })).filter((g) => g.rows.length > 0);
  return (
    <Page
      title="Companies"
      lead="Add a company, save what it has published, then see which offerings fit which roles."
      actions={<button type="button" className="primary" onClick={() => setAdding(true)}>Add company</button>}
    >
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={!isMap} onClick={() => setParams({}, { replace: true })}>List<span className="count">{data.length}</span></button>
        <button type="button" role="tab" aria-selected={isMap} onClick={() => setParams({ view: "map" }, { replace: true })}>Map</button>
      </div>
      {data.length === 0 && <Empty>No companies in this industry yet.</Empty>}
      {isMap ? <PlacesMap companies={data} /> : (
        <div className="stack">
          {groups.map(({ industry, rows }) => <IndustryTable key={industry.id} name={industry.name} rows={rows} />)}
        </div>
      )}
      {adding && <AddCompany onClose={() => setAdding(false)} />}
    </Page>
  );
}

function IndustryTable({ name, rows }: { name: string; rows: CompanyRow[] }) {
  const contacted = rows.filter((c) => c.contacted > 0);
  const positive = rows.reduce((n, c) => n + c.positive, 0);
  return (
    <section>
      <h2>{name}</h2>
      <p className="muted">
        {plural(rows.length, "company", "companies")}. You contacted {plural(rows.reduce((n, c) => n + c.contacted, 0), "person", "people")} at {contacted.length} of them and got {plural(positive, "positive reply", "positive replies")}.
      </p>
      <div className="scroll">
        <table>
          <thead><tr><th>Company</th><th>Location</th><th>Current events</th><th>To review</th><th>People</th><th>Contacted</th><th>Positive</th><th>Last contact</th></tr></thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td><Link to={`/companies/${a.id}`}>{a.name}</Link>{a.isSample && <span className="tag">Sample</span>}<small>{a.about || plural(a.sources, "source")}</small></td>
                <td>{a.location || <span className="muted">Not known</span>}</td>
                <td className="number">{a.signals || <Dash />}</td>
                <td className="number">{a.toReview ? <b>{a.toReview}</b> : <Dash />}</td>
                <td className="number">{a.people || <Dash />}</td>
                <td className="number">{a.contacted || <Dash />}</td>
                <td className="number">{a.positive || <Dash />}</td>
                <td>{a.lastContactOn ? fullDay(a.lastContactOn) : <span className="muted">Never</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const Dash = () => <span className="muted">0</span>;

function PlacesMap({ companies }: { companies: CompanyRow[] }) {
  const { data: ranked, error } = useData<T.Ranked[]>(useIndustryPath("/people"));
  const [params, setParams] = useSearchParams();
  if (!ranked) return <Loading error={error} />;
  const layer = params.get("of") === "people" ? "people" : "companies";
  const selected = params.get("state");
  const set = (change: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(change)) value ? next.set(key, value) : next.delete(key);
    setParams(next, { replace: true });
  };
  const placeOf = (r: T.Ranked) => r.contact.location || r.company.location;
  const people = ranked.filter((r) => r.contact.lastContactedOn);
  const places = layer === "people" ? people.map(placeOf) : companies.map((c) => c.location);
  const counts = new Map<string, number>();
  for (const code of places.map(stateOf)) if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
  const most = Math.max(1, ...counts.values());
  const elsewhere = places.filter((p) => !stateOf(p)).length;
  const isShown = (place: string) => !selected || stateOf(place) === selected;
  const companiesHere = companies.filter((c) => isShown(c.location));
  const peopleHere = people.filter((r) => isShown(placeOf(r)));
  const stateName = selected && STATES[selected]?.[0];
  return (
    <div className="columns">
      <section>
        <label className="row">Show
          <select value={layer} onChange={(e) => set({ of: e.target.value === "people" ? "people" : null })}>
            <option value="companies">Companies</option>
            <option value="people">People you contacted</option>
          </select>
        </label>
        <div className="map" role="group" aria-label="States">
          {Object.entries(STATES).map(([code, [name, column, row]]) => {
            const n = counts.get(code) ?? 0;
            const isOn = code === selected;
            return (
              <button key={code} type="button" className={n ? `step${Math.ceil((n / most) * 4)}` : ""} style={{ gridColumn: column, gridRow: row }} disabled={n === 0 && !isOn} aria-pressed={isOn} aria-label={`${name}: ${n}`} title={`${name}: ${n}`} onClick={() => set({ state: isOn ? null : code })}>
                {code}{n > 0 && <b>{n}</b>}
              </button>
            );
          })}
        </div>
        <p className="readout">{elsewhere > 0 ? `${elsewhere} more have no known US state.` : "Select a state to see who is there."}</p>
      </section>
      <div className="stack">
        <section>
          <div className="row between"><h2>Companies{stateName && ` in ${stateName}`} <span className="count">{companiesHere.length}</span></h2>{selected && <button type="button" className="quiet" onClick={() => set({ state: null })}>Show all states</button>}</div>
          <ul className="list places">
            {companiesHere.map((c) => <li key={c.id}><Link to={`/companies/${c.id}`}>{c.name}</Link><span>{c.location || <span className="muted">Not known</span>}</span></li>)}
          </ul>
        </section>
        <section>
          <h2>People you contacted{stateName && ` in ${stateName}`} <span className="count">{peopleHere.length}</span></h2>
          <ul className="list places">
            {peopleHere.map((r) => <li key={r.contact.id}><Link to={`/people?q=${encodeURIComponent(r.contact.name)}`}>{r.contact.name}</Link><span><Place own={r.contact.location} company={r.company.location} /></span><small>{r.contact.title}, {r.company.name}</small></li>)}
          </ul>
        </section>
      </div>
    </div>
  );
}

function AddCompany({ onClose }: { onClose: () => void }) {
  const { reference, industryId } = useReference();
  const { busy, run } = useAction();
  const navigate = useNavigate();
  const choices = leaves(reference.industries);
  const [form, setForm] = useState({ name: "", about: "", location: "", industryId: (choices.find((i) => within(reference.industries, industryId || i.id).has(i.id)) ?? choices[0])?.id ?? "" });
  return (
    <Dialog title="Add company" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run("add", async () => {
            const company = await call<T.Company>("POST", "/companies", form);
            navigate(`/companies/${company.id}?tab=sources`);
          });
        }}
      >
        <Field label="Name"><input required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Short description" hint="Optional"><input value={form.about} onChange={(e) => setForm({ ...form, about: e.target.value })} /></Field>
        <Field label="Location" hint="Optional. City and state of the head office"><input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Field>
        <Field label="Industry">
          <select value={form.industryId} onChange={(e) => setForm({ ...form, industryId: e.target.value })}>
            <IndustryOptions only={(i) => choices.includes(i)} />
          </select>
        </Field>
        <button className="primary" disabled={busy !== null}>Add company</button>
      </form>
    </Dialog>
  );
}
