import { type ReactNode, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { isFor, kindsIn, personasOf, tree } from "../../shared/catalog.ts";
import type * as T from "../../shared/types.ts";
import { type Library, call, useData } from "../api.ts";
import { Checks, Empty, Field, Lines, Page, Results, RolePicker, useAction, useReference, useWords } from "../ui.tsx";
import { Develop } from "./Develop.tsx";
import { JointDialog, scopeText } from "./Offerings.tsx";

const BLANK: Omit<T.Offering, "id"> = { practiceId: null, name: "", problem: "", industryIds: [], kinds: [], personaIds: [], signs: [], keywords: [], proof: [], useful: "", question: "", size: "", poorFit: [], archived: false };

export function Offering() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const { reference, reloadReference } = useReference();
  const words = useWords();
  const { busy, run } = useAction();
  const { data: library } = useData<Library>("/library");
  const [editing, setEditing] = useState(false);
  const [joining, setJoining] = useState<T.Joint | "new" | null>(null);
  const navigate = useNavigate();
  if (id === "new") {
    const persona = reference.personas.find((p) => p.id === params.get("persona"));
    const initial = { ...BLANK, practiceId: params.get("group"), problem: params.get("problem") ?? "", ...(persona ? { industryIds: [persona.industryId], personaIds: [persona.id] } : {}) };
    return <Page title={`Add ${words.item}`}><OfferingForm initial={initial} onDone={(saved) => navigate(saved ? `/offerings/${saved}` : -1 as never)} /></Page>;
  }
  const offering = reference.offerings.find((o) => o.id === id);
  if (!offering) return <Page title="Not found"><p><Link to="/offerings">See all {words.items}</Link></p></Page>;
  const personas = personasOf(offering, reference.personas, reference.industries);
  const practice = reference.practices.find((p) => p.id === offering.practiceId);
  const joints = reference.joints.filter((j) => j.offeringId === id);
  const setArchived = (archived: boolean) => run("archive", async () => { await call("PATCH", `/offerings/${id}`, { archived }); await reloadReference(); return archived ? "Archived. Old results stay, but nothing new uses it." : "Restored."; });
  return (
    <Page
      title={offering.name}
      lead={<><Link to={`/offerings${practice ? `?group=${practice.id}` : ""}`}>{practice?.name ?? `No ${words.group} yet`}</Link>. {scopeText(offering, reference)}.{offering.archived && <span className="tag">Archived</span>}</>}
      actions={!editing && <><button type="button" onClick={() => setEditing(true)}>Edit</button><button type="button" className="quiet" disabled={busy !== null} onClick={() => setArchived(!offering.archived)}>{offering.archived ? "Restore" : "Archive"}</button></>}
    >
      {editing ? <OfferingForm id={id} initial={offering} onDone={() => setEditing(false)} /> : (
        <div className="columns">
          <div className="stack">
            <p className="big">{offering.problem}</p>
            <section>
              <h2>Who it is for</h2>
              {personas.length === 0 && <Empty>No persona yet. Edit it, then choose kinds of role or single personas.</Empty>}
              <ul className="list">
                {tree(reference.industries).filter((t) => personas.some((p) => p.industryId === t.industry.id)).map(({ industry }) => (
                  <li key={industry.id}><Link to={`/industries/${industry.id}`}>{industry.name}</Link><span className="links">{personas.filter((p) => p.industryId === industry.id).map((p) => <Link key={p.id} to={`/personas/${p.id}`}>{p.name}</Link>)}</span></li>
                ))}
              </ul>
            </section>
            <div className="facts">
              <Fact title="Signs of need" items={offering.signs} />
              <Fact title="When it is a poor fit" items={offering.poorFit} />
              <Fact title="Proof" items={offering.proof} empty="No proof yet. A draft cannot claim a result." />
              <section>
                <h2>In a first conversation</h2>
                <dl className="lines">
                  <dt>You can send</dt><dd>{offering.useful || "Nothing yet"}</dd>
                  <dt>You can ask</dt><dd>{offering.question || "Nothing yet"}</dd>
                  <dt>Typical size</dt><dd>{offering.size || "Not known"}</dd>
                </dl>
              </section>
            </div>
            <section>
              <div className="row between"><h2>Partners</h2><button type="button" className="quiet" disabled={reference.partners.length === 0} onClick={() => setJoining("new")}>Add partner</button></div>
              {joints.length === 0 ? <Empty>You sell this alone.{reference.partners.length === 0 && <> <Link to="/offerings?view=partners">Add a partner</Link> first.</>}</Empty> : (
                <ul className="list">{joints.map((j) => (
                  <li key={j.id}><b>{reference.partners.find((p) => p.id === j.partnerId)?.name}</b><span>{j.ours} {j.theirs}</span><button type="button" className="quiet" onClick={() => setJoining(j)}>Edit</button></li>
                ))}</ul>
              )}
            </section>
            <section><h2>Results</h2><p><Results tally={library?.byOffering[id]} /></p></section>
          </div>
          <Develop key={id} subject="offering" subjectId={id} name={offering.name} />
        </div>
      )}
      {joining && <JointDialog offering={offering} {...(joining === "new" ? {} : { joint: joining })} onClose={() => setJoining(null)} />}
    </Page>
  );
}

export function Fact({ title, items, empty = "Nothing yet.", action }: { title: string; items: string[]; empty?: string; action?: (item: string) => ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      {items.length === 0 ? <Empty>{empty}</Empty> : <ul className="points">{items.map((x) => <li key={x}>{x}{action?.(x)}</li>)}</ul>}
    </section>
  );
}

function OfferingForm({ id, initial, onDone }: { id?: string; initial: Omit<T.Offering, "id">; onDone: (id?: string) => void }) {
  const { reference, reloadReference } = useReference();
  const words = useWords();
  const { busy, run } = useAction();
  const [form, setForm] = useState(initial);
  const [isEvery, setIsEvery] = useState(initial.industryIds.length === 0);
  const text = (key: "name" | "problem" | "useful" | "question" | "size") => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  const lines = (key: "signs" | "keywords" | "proof" | "poorFit") => ({ value: form[key], onChange: (value: string[]) => setForm({ ...form, [key]: value }) });
  const scope = { industryIds: isEvery ? [] : form.industryIds };
  const inScope = (p: T.Persona) => (isEvery || form.industryIds.length > 0) && isFor(scope, reference.industries, p.industryId);
  const covered = personasOf({ ...form, ...scope }, reference.personas.filter(inScope), reference.industries);
  const save = () =>
    run("save", async () => {
      if (!isEvery && form.industryIds.length === 0) throw new Error("Choose at least one industry, or choose every industry.");
      const { id: _, ...record } = form as T.Offering;
      // A persona outside the chosen industries has no effect, so it is not saved.
      const personaIds = form.personaIds.filter((x) => reference.personas.some((p) => p.id === x && inScope(p)));
      const body = { ...record, ...scope, personaIds };
      const saved = await (id ? call<T.Offering>("PATCH", `/offerings/${id}`, body) : call<T.Offering>("POST", "/offerings", body));
      await reloadReference();
      onDone(saved.id);
      return "Saved.";
    });
  return (
    <form className="panel form wide" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="pair">
        <Field label="Name"><input required {...text("name")} /></Field>
        <Field label={words.Group}>
          <select value={form.practiceId ?? ""} onChange={(e) => setForm({ ...form, practiceId: e.target.value || null })}>
            <option value="">None yet</option>
            {reference.practices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Problem it solves"><textarea required rows={2} {...text("problem")} /></Field>
      <fieldset className="roles">
        <legend>Industries</legend>
        <div>
          <label className="check"><input type="radio" name="scope" checked={isEvery} onChange={() => setIsEvery(true)} />Every industry</label>
          <label className="check"><input type="radio" name="scope" checked={!isEvery} onChange={() => setIsEvery(false)} />Only some</label>
        </div>
      </fieldset>
      {!isEvery && <Checks label="Which industries" hint="A wider industry includes everything below it." options={tree(reference.industries).map(({ industry, level }) => ({ ...industry, level }))} value={form.industryIds} onChange={(industryIds) => setForm({ ...form, industryIds })} />}
      <Checks label="Kinds of role that have this problem" hint="Each kind covers one persona or more in each industry above, also in industries that you add later." options={kindsIn(reference.personas).map((k) => ({ id: k, name: k }))} value={form.kinds} onChange={(kinds) => setForm({ ...form, kinds })} />
      <details open={form.personaIds.length > 0}>
        <summary>Single personas, if a whole kind is too wide</summary>
        <RolePicker label="Personas" only={inScope} value={form.personaIds} onChange={(personaIds) => setForm({ ...form, personaIds })} />
      </details>
      <p className="muted">{covered.length ? `For ${covered.map((p) => `${p.name} (${reference.industries.find((i) => i.id === p.industryId)?.name})`).join(", ")}.` : "It is not for any persona yet."}</p>
      <Lines label="Proof" hint="One on each line. A draft can use only these results." {...lines("proof")} />
      <div className="pair">
        <Lines label="Signs of need" {...lines("signs")} />
        <Lines label="When it is a poor fit" {...lines("poorFit")} />
      </div>
      <Lines label="Keywords" hint="One on each line. Used only when Claude is off." {...lines("keywords")} />
      <Field label="Something useful you can send" hint='Completes the sentence "I can send you ..."'><input {...text("useful")} /></Field>
      <div className="pair">
        <Field label="Opening question"><input {...text("question")} /></Field>
        <Field label="Typical size" hint="Time or price"><input {...text("size")} /></Field>
      </div>
      <div className="row"><button className="primary" disabled={busy !== null}>Save</button><button type="button" onClick={() => onDone()}>Cancel</button></div>
    </form>
  );
}
