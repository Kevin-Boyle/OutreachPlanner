import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { kindsIn, leaves, personasOf, within } from "../../shared/catalog.ts";
import type * as T from "../../shared/types.ts";
import { type Library, call, useData } from "../api.ts";
import { Dialog, Empty, Field, IndustryOptions, Lines, Page, Results, plural, useAction, useReference, useWords } from "../ui.tsx";
import { Develop } from "./Develop.tsx";
import { Fact } from "./Offering.tsx";

const NO_KIND = "Other roles";

/** One row for each kind of role and one column for each industry. */
export function Personas() {
  const { reference, industryId } = useReference();
  const [adding, setAdding] = useState(false);
  const scope = industryId ? within(reference.industries, industryId) : null;
  const active = reference.personas.filter((p) => !p.archived && (!scope || scope.has(p.industryId)));
  const industries = reference.industries.filter((i) => active.some((p) => p.industryId === i.id));
  const order = leaves(reference.industries).map((i) => i.id);
  industries.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const kinds = [...kindsIn(active), ...(active.some((p) => !p.kind) ? [""] : [])];
  const archived = reference.personas.filter((p) => p.archived && (!scope || scope.has(p.industryId)));
  return (
    <Page title="Personas" lead="The people you sell to. Read across a row to see how one kind of role differs between industries." actions={<button type="button" className="primary" onClick={() => setAdding(true)}>Add persona</button>}>
      {active.length === 0 ? <Empty>No personas in this industry yet.</Empty> : (
        <div className="scroll">
          <table className="matrix">
            <thead><tr><th>Kind of role</th>{industries.map((i) => <th key={i.id}><Link to={`/industries/${i.id}`}>{i.name}</Link></th>)}</tr></thead>
            <tbody>
              {kinds.map((kind) => (
                <tr key={kind}>
                  <th scope="row">{kind || NO_KIND}{kind && active.filter((p) => p.kind === kind).length > 1 && <Link to={`/personas/compare/${encodeURIComponent(kind)}`}>Compare</Link>}</th>
                  {industries.map((i) => {
                    const here = active.filter((p) => p.industryId === i.id && p.kind === kind);
                    return <td key={i.id}>{here.length === 0 ? <span className="muted">None</span> : here.map((p) => <div key={p.id}><Link to={`/personas/${p.id}`}>{p.name}</Link><small>{p.problems[0] ?? p.responsibilities}</small></div>)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {archived.length > 0 && <section><h2>Archived</h2><p className="links">{archived.map((p) => <Link key={p.id} to={`/personas/${p.id}`}>{p.name}, {reference.industries.find((i) => i.id === p.industryId)?.name}</Link>)}</p></section>}
      {adding && <Dialog title="Add persona" onClose={() => setAdding(false)}><PersonaForm onDone={() => setAdding(false)} /></Dialog>}
    </Page>
  );
}

export function ComparePersonas() {
  const { kind = "" } = useParams();
  const { reference, industryId } = useReference();
  const words = useWords();
  const navigate = useNavigate();
  const { data: library } = useData<Library>("/library");
  const scope = industryId ? within(reference.industries, industryId) : null;
  const active = reference.personas.filter((p) => !p.archived && (!scope || scope.has(p.industryId)));
  const order = leaves(reference.industries).map((i) => i.id);
  const personas = active.filter((p) => p.kind === kind).sort((a, b) => order.indexOf(a.industryId) - order.indexOf(b.industryId));
  const offeringsFor = (p: T.Persona) => reference.offerings.filter((o) => !o.archived && personasOf(o, [p], reference.industries).length > 0);
  const lists = personas.map(offeringsFor);
  const shared = (lists[0] ?? []).filter((o) => lists.every((l) => l.includes(o)));
  const buying = [...new Set(personas.map((p) => p.buyingRole))];
  const rows: [string, (p: T.Persona, i: number) => ReactNode][] = [
    ["Role in a purchase", (p) => p.buyingRole],
    ["What they do", (p) => p.responsibilities],
    ["Pains", (p) => <Points items={p.problems} />],
    ["Challenges", (p) => <Points items={p.challenges} />],
    ["Where you can help", (p) => <Points items={p.opportunities} />],
    ["Measured on", (p) => p.measures.join(", ")],
    [`${words.Items} only for some of them`, (_, i) => <ul>{lists[i]!.filter((o) => !shared.includes(o)).map((o) => <li key={o.id}><Link to={`/offerings/${o.id}`}>{o.name}</Link></li>)}</ul>],
    ["Results", (p) => <Results tally={library?.byPersona[p.id]} />],
  ];
  return (
    <Page
      title={kind}
      lead={personas.length < 2 ? undefined : <>{buying.length === 1 ? `This role ${buying[0]} in each of these industries.` : "This role does not have the same power in each industry."} {shared.length > 0 ? <>The same for all: {shared.map((o, i) => <span key={o.id}>{i > 0 && ", "}<Link to={`/offerings/${o.id}`}>{o.name}</Link></span>)}.</> : `No ${words.item} is for all of them.`}</>}
      actions={<label className="row">Kind of role<select value={kind} onChange={(e) => navigate(`/personas/compare/${encodeURIComponent(e.target.value)}`)}>{kindsIn(active).map((k) => <option key={k}>{k}</option>)}{!kindsIn(active).includes(kind) && <option>{kind}</option>}</select></label>}
    >
      <p><Link to="/personas">All personas</Link></p>
      {personas.length === 0 ? <Empty>No persona of this kind in the industry that the menu shows.</Empty> : (
        <div className="scroll">
          <table className="matrix compare-roles">
            <thead><tr><th><span className="hidden">Subject</span></th>{personas.map((p) => <th key={p.id}><small>{reference.industries.find((i) => i.id === p.industryId)?.name}</small><Link to={`/personas/${p.id}`}>{p.name}</Link></th>)}</tr></thead>
            <tbody>{rows.map(([label, cell]) => <tr key={label}><th scope="row">{label}</th>{personas.map((p, i) => <td key={p.id}>{cell(p, i)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </Page>
  );
}

const Points = ({ items }: { items: string[] }) => (items.length === 0 ? <span className="muted">Nothing yet</span> : <ul className="points">{items.map((x) => <li key={x}>{x}</li>)}</ul>);

export function Persona() {
  const { id = "" } = useParams();
  const { reference, reloadReference } = useReference();
  const words = useWords();
  const { busy, run } = useAction();
  const { data: library } = useData<Library>("/library");
  const [editing, setEditing] = useState(false);
  const persona = reference.personas.find((p) => p.id === id);
  if (!persona) return <Page title="Persona not found"><p><Link to="/personas">See all personas</Link></p></Page>;
  const industry = reference.industries.find((i) => i.id === persona.industryId)!;
  const offerings = reference.offerings.filter((o) => !o.archived && personasOf(o, [persona], reference.industries).length > 0);
  const others = reference.personas.filter((p) => !p.archived && p.kind && p.kind === persona.kind && p.id !== id);
  const setArchived = (archived: boolean) => run("archive", async () => { await call("PATCH", `/personas/${id}`, { archived }); await reloadReference(); return archived ? "Archived. Old results stay, but nothing new uses it." : "Restored."; });
  return (
    <Page
      title={persona.name}
      lead={<><Link to={`/industries/${industry.id}`}>{industry.name}</Link>, {persona.buyingRole}. {persona.responsibilities}{persona.archived && <span className="tag">Archived</span>}</>}
      actions={!editing && <><button type="button" onClick={() => setEditing(true)}>Edit</button><button type="button" className="quiet" disabled={busy !== null} onClick={() => setArchived(!persona.archived)}>{persona.archived ? "Restore" : "Archive"}</button></>}
    >
      {editing ? <PersonaForm persona={persona} onDone={() => setEditing(false)} /> : (
        <div className="columns">
          <div className="stack">
            <div className="facts">
              <Fact title="Pains" items={persona.problems} />
              <Fact title="Challenges" items={persona.challenges} />
            </div>
            <Fact title="Where you can help" items={persona.opportunities} action={(x) => <> <Link className="small" to={`/offerings/new?persona=${id}&problem=${encodeURIComponent(x)}`}>Make {words.item === "offering" ? "an offering" : "a product"}</Link></>} />
            <section>
              <h2>{words.Items} for them</h2>
              {offerings.length === 0 && <Empty>Nothing yet.</Empty>}
              <ul className="list">{offerings.map((o) => <li key={o.id}><Link to={`/offerings/${o.id}`}>{o.name}</Link><span>{o.problem}</span></li>)}</ul>
            </section>
            <div className="facts">
              <Fact title="Measured on" items={persona.measures} />
              <Fact title="Job titles" items={persona.titles} />
            </div>
            {persona.notes && <section><h2>Your notes</h2><p className="notes">{persona.notes}</p></section>}
            <section>
              <h2>Results</h2>
              <p>{plural(library?.people[id] ?? 0, "person", "people")} in your list. <Results tally={library?.byPersona[id]} />.</p>
            </section>
            {others.length > 0 && (
              <section>
                <div className="row between"><h2>The same kind of role elsewhere</h2><Link to={`/personas/compare/${encodeURIComponent(persona.kind)}`}>Compare them</Link></div>
                <ul className="list">{others.map((p) => <li key={p.id}><Link to={`/personas/${p.id}`}>{p.name}</Link><span>{p.problems[0]}</span><small>{reference.industries.find((i) => i.id === p.industryId)?.name}</small></li>)}</ul>
              </section>
            )}
          </div>
          <Develop key={id} subject="persona" subjectId={id} name={`the ${persona.name.toLowerCase()}`} />
        </div>
      )}
    </Page>
  );
}

const BUYING: T.BuyingRole[] = ["decides", "influences", "uses", "can block"];

export function PersonaForm({ persona, industryId, onDone }: { persona?: T.Persona; industryId?: string; onDone: () => void }) {
  const { reference, reloadReference, industryId: inMenu } = useReference();
  const { busy, run } = useAction();
  const choices = leaves(reference.industries);
  const [form, setForm] = useState<Omit<T.Persona, "id" | "editedOn">>(persona ?? {
    industryId: industryId ?? choices.find((i) => i.id === inMenu)?.id ?? choices[0]?.id ?? "", name: "", kind: "", buyingRole: "influences", responsibilities: "", measures: [], problems: [], challenges: [], opportunities: [], titles: [], notes: "", archived: false,
  });
  const lines = (key: "measures" | "problems" | "challenges" | "opportunities" | "titles") => ({ value: form[key], onChange: (value: string[]) => setForm({ ...form, [key]: value }) });
  const text = (key: "name" | "kind" | "responsibilities" | "notes") => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  const save = () => run("save", async () => {
    const { id: _, editedOn: __, ...body } = form as T.Persona;
    await (persona ? call("PATCH", `/personas/${persona.id}`, body) : call("POST", "/personas", body));
    await reloadReference();
    onDone();
    return "Saved.";
  });
  return (
    <form className={persona ? "panel form wide" : ""} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="pair">
        <Field label="Name"><input required {...text("name")} /></Field>
        {!persona && <Field label="Industry"><select value={form.industryId} onChange={(e) => setForm({ ...form, industryId: e.target.value })}><IndustryOptions only={(i) => choices.includes(i) || i.id === industryId} /></select></Field>}
        <Field label="Kind of role" hint="Use the same words in each industry, so that you can compare."><input list="kinds" {...text("kind")} /></Field>
        <Field label="In a purchase, this role"><select value={form.buyingRole} onChange={(e) => setForm({ ...form, buyingRole: e.target.value as T.BuyingRole })}>{BUYING.map((b) => <option key={b}>{b}</option>)}</select></Field>
      </div>
      <datalist id="kinds">{kindsIn(reference.personas).map((k) => <option key={k} value={k} />)}</datalist>
      <Field label="What they do"><textarea rows={2} {...text("responsibilities")} /></Field>
      <Lines label="Job titles" hint="One on each line. A new contact with one of these titles gets this persona." {...lines("titles")} />
      <Lines label="Pains" {...lines("problems")} />
      <Lines label="Challenges" hint="Why the pains are hard to fix. One on each line" {...lines("challenges")} />
      <Lines label="Where you can help" {...lines("opportunities")} />
      <Lines label="Measured on" {...lines("measures")} />
      <Field label="Your notes" hint="If Claude is on, it reads these notes when it matches and drafts."><textarea rows={3} {...text("notes")} /></Field>
      <div className="row"><button className="primary" disabled={busy !== null}>Save</button>{persona && <button type="button" onClick={onDone}>Cancel</button>}</div>
    </form>
  );
}
