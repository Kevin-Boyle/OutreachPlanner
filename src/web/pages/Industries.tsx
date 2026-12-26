import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { isFor, pathTo, personasOf, tree, within } from "../../shared/catalog.ts";
import { type Tally, sum } from "../../shared/compare.ts";
import type * as T from "../../shared/types.ts";
import { type Library, call, useData } from "../api.ts";
import { Dialog, Empty, Field, IndustryOptions, Lines, Loading, Page, Results, plural, useAction, useReference, useWords } from "../ui.tsx";
import { Develop } from "./Develop.tsx";
import { Fact } from "./Offering.tsx";
import { PersonaForm } from "./Personas.tsx";

export function Industries() {
  const { id } = useParams();
  const { reference } = useReference();
  const { data: library, error } = useData<Library>("/library");
  const [adding, setAdding] = useState(false);
  if (!library) return <Loading error={error} />;
  const industry = reference.industries.find((i) => i.id === id);
  const nodes = tree(reference.industries);
  return (
    <div className="library">
      <nav className="index" aria-label="Industries">
        <Link to="/industries" aria-current={!industry}>All industries</Link>
        {nodes.map(({ industry: i, level }) => <Link key={i.id} to={`/industries/${i.id}`} aria-current={i.id === id} style={{ paddingLeft: 10 + level * 18 }}>{i.name}</Link>)}
      </nav>
      <div>
        {industry ? <Industry key={industry.id} industry={industry} library={library} /> : (
          <Page title="Industries" lead="Wider industries contain narrower ones. Each one has its own personas and pressures." actions={<button type="button" className="primary" onClick={() => setAdding(true)}>Add industry</button>}>
            <Overview nodes={nodes} library={library} />
          </Page>
        )}
      </div>
      {adding && <IndustryDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

/** Adds the counts of an industry and of all the industries inside it. */
function useTotals(library: Library) {
  const { reference } = useReference();
  return (id: string) => {
    const ids = [...within(reference.industries, id)];
    const tallies = ids.flatMap((i) => library.byIndustry[i] ?? []);
    return {
      companies: ids.reduce((n, i) => n + (library.companies[i] ?? 0), 0),
      personas: reference.personas.filter((p) => ids.includes(p.industryId) && !p.archived).length,
      offerings: reference.offerings.filter((o) => !o.archived && ids.some((i) => isFor(o, reference.industries, i))).length,
      results: tallies.length ? (sum(tallies) as Tally) : undefined,
    };
  };
}

function Overview({ nodes, library }: { nodes: { industry: T.Industry; level: number }[]; library: Library }) {
  const totals = useTotals(library);
  const words = useWords();
  return (
    <div className="scroll">
      <table>
        <thead><tr><th>Industry</th><th>Personas</th><th>{words.Items}</th><th>Companies</th><th>Results</th></tr></thead>
        <tbody>
          {nodes.map(({ industry, level }) => {
            const t = totals(industry.id);
            return (
              <tr key={industry.id} className={level === 0 ? "sector" : ""}>
                <td style={{ paddingLeft: level * 24 }}><Link to={`/industries/${industry.id}`}>{industry.name}</Link></td>
                <td className="number">{t.personas}</td><td className="number">{t.offerings}</td><td className="number">{t.companies}</td><td><Results tally={t.results} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Industry({ industry, library }: { industry: T.Industry; library: Library }) {
  const { reference, setIndustry } = useReference();
  const words = useWords();
  const navigate = useNavigate();
  const totals = useTotals(library);
  const [dialog, setDialog] = useState<"edit" | "inside" | "persona" | null>(null);
  const inside = reference.industries.filter((i) => i.parentId === industry.id);
  const personas = reference.personas.filter((p) => p.industryId === industry.id && !p.archived);
  const offerings = reference.offerings.filter((o) => !o.archived && [...within(reference.industries, industry.id)].some((i) => isFor(o, reference.industries, i)));
  const groups = [...reference.practices.map((p) => ({ id: p.id as string | null, name: p.name })), { id: null, name: `No ${words.group} yet` }];
  const wider = pathTo(reference.industries, industry.id).slice(0, -1);
  const { companies, results } = totals(industry.id);
  return (
    <Page
      title={industry.name}
      lead={<>{wider.map((w) => <span key={w.id}>Part of <Link to={`/industries/${w.id}`}>{w.name}</Link>. </span>)}{industry.summary}</>}
      actions={<><button type="button" onClick={() => setDialog("edit")}>Edit</button><button type="button" onClick={() => setDialog("inside")}>Add industry inside</button></>}
    >
      <div className="stack">
        <p>
          <button type="button" className="link" onClick={() => { setIndustry(industry.id); navigate("/companies"); }}>{plural(companies, "company", "companies")}</button>. <Results tally={results} />.
        </p>
        {inside.length > 0 && (
          <section>
            <h2>Industries inside</h2>
            <ul className="list">{inside.map((i) => { const t = totals(i.id); return <li key={i.id}><Link to={`/industries/${i.id}`}>{i.name}</Link><span>{i.summary}</span><small>{plural(t.personas, "persona")}, {plural(t.companies, "company", "companies")}</small></li>; })}</ul>
          </section>
        )}
        {(personas.length > 0 || inside.length === 0) && (
          <section>
            <div className="row between"><h2>Personas</h2><button type="button" className="quiet" onClick={() => setDialog("persona")}>Add persona</button></div>
            {personas.length === 0 && <Empty>No personas yet. Add one, or use the conversation below.</Empty>}
            <div className="cards">
              {personas.map((p) => {
                const count = offerings.filter((o) => personasOf(o, [p], reference.industries).length > 0).length;
                return (
                  <article key={p.id} className="panel">
                    <h3><Link to={`/personas/${p.id}`}>{p.name}</Link> <small>{p.buyingRole}</small></h3>
                    <p>{p.problems[0] ?? p.responsibilities}</p>
                    <small>{count ? plural(count, words.item, words.items) : <span className="hold">Nothing for them yet</span>}</small>
                  </article>
                );
              })}
            </div>
          </section>
        )}
        <div className="facts">
          <Fact title="Pressures" items={industry.pressures} />
          <section>
            <h2>{words.Items}</h2>
            {offerings.length === 0 && <Empty>Nothing for this industry yet.</Empty>}
            {groups.map((g) => {
              const rows = offerings.filter((o) => o.practiceId === g.id);
              return rows.length > 0 && <div key={g.id} className="group"><h3>{g.name}</h3><ul>{rows.map((o) => <li key={o.id}><Link to={`/offerings/${o.id}`}>{o.name}</Link> <small>{o.industryIds.length === 0 ? "every industry" : o.industryIds.length > 1 ? "several industries" : "only here"}</small></li>)}</ul></div>;
            })}
          </section>
        </div>
        <Develop subject="industry" subjectId={industry.id} name={industry.name.toLowerCase()} />
      </div>
      {dialog === "edit" && <IndustryDialog industry={industry} onClose={() => setDialog(null)} />}
      {dialog === "inside" && <IndustryDialog parentId={industry.id} onClose={() => setDialog(null)} />}
      {dialog === "persona" && <Dialog title="Add persona" onClose={() => setDialog(null)}><PersonaForm industryId={industry.id} onDone={() => setDialog(null)} /></Dialog>}
    </Page>
  );
}

function IndustryDialog({ industry, parentId = null, onClose }: { industry?: T.Industry; parentId?: string | null; onClose: () => void }) {
  const { reference, reloadReference } = useReference();
  const { busy, run } = useAction();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: industry?.name ?? "", summary: industry?.summary ?? "", parentId: industry ? industry.parentId : parentId, pressures: industry?.pressures ?? [], departments: industry?.departments ?? [] });
  const own = industry ? within(reference.industries, industry.id) : new Set<string>();
  const save = () => run("save", async () => {
    const saved = await (industry ? call<T.Industry>("PATCH", `/industries/${industry.id}`, form) : call<T.Industry>("POST", "/industries", form));
    await reloadReference();
    onClose();
    navigate(`/industries/${saved.id}`);
    return "Saved.";
  });
  return (
    <Dialog title={industry ? "Edit industry" : "Add industry"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Name"><input required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Part of"><select value={form.parentId ?? ""} onChange={(e) => setForm({ ...form, parentId: e.target.value || null })}><option value="">Nothing. It is a top level</option><IndustryOptions only={(i) => !own.has(i.id)} /></select></Field>
        <Field label="Summary"><textarea rows={3} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></Field>
        <Lines label="Pressures" value={form.pressures} onChange={(pressures) => setForm({ ...form, pressures })} />
        <Lines label="Departments" value={form.departments} onChange={(departments) => setForm({ ...form, departments })} />
        <div className="row">
          <button className="primary" disabled={busy !== null}>Save</button>
          {industry && <button type="button" className="danger" disabled={busy !== null} onClick={() => confirm(`Remove ${industry.name}?`) && run("remove", async () => { await call("DELETE", `/industries/${industry.id}`); await reloadReference(); onClose(); navigate("/industries"); return "Removed."; })}>Remove</button>}
        </div>
      </form>
    </Dialog>
  );
}
