import { useState } from "react";
import { Link } from "react-router";
import { leaves, pathTo, personasOf, within } from "../../shared/catalog.ts";
import type * as T from "../../shared/types.ts";
import { type Library, call, useData } from "../api.ts";
import { Empty, Field, Page, fullDay, plural, useAction, useReference, useWords } from "../ui.tsx";

export const ORIGIN: Record<T.Origin, string> = {
  starter: "From the starter set for this industry, which is general knowledge",
  common: "A role that most industries have. Nothing in it is specific yet",
  claude: "Suggested by Claude from general knowledge",
  chat: "From an answer that you pasted",
  you: "You added this",
};

/** The first screen about buyers. It shows one industry at a time, because the personas of two industries are different people. */
export function Personas() {
  const { reference, industryId } = useReference();
  const industry = reference.industries.find((i) => i.id === industryId);
  const isWide = industry && reference.industries.some((i) => i.parentId === industry.id) && !reference.personas.some((p) => p.industryId === industry.id && !p.archived);
  return industry && !isWide ? <Buyers key={industry.id} industry={industry} /> : <ChooseIndustry within={industry} />;
}

function ChooseIndustry({ within: wide }: { within: T.Industry | undefined }) {
  const { reference, reloadReference, setIndustry } = useReference();
  const { data: starters } = useData<{ id: string; name: string; summary: string }[]>("/starters");
  const { busy, run } = useAction();
  const [text, setText] = useState("");
  const [unknown, setUnknown] = useState<string | null>(null);
  const scope = wide ? within(reference.industries, wide.id) : null;
  const industries = leaves(reference.industries).filter((i) => !scope || scope.has(i.id));
  const find = (words: string, useCommonRoles = false) =>
    run("find", async () => {
      const found = await call<{ industryId: string | null; from?: string; name?: string }>("POST", "/discover", { text: words, useCommonRoles });
      if (!found.industryId) return setUnknown(found.name!);
      await reloadReference();
      setIndustry(found.industryId);
    });
  return (
    <Page title="Who buys from you?" lead="Say which industry you focus on. The planner shows who works there, what makes their work hard, and where you can help." actions={<Link className="button" to="/personas/compare">Compare industries</Link>}>
      <form className="ask" onSubmit={(e) => { e.preventDefault(); setUnknown(null); find(text); }}>
        <input required aria-label="The industry that you focus on" placeholder="For example, I focus on healthcare providers" value={text} onChange={(e) => { setText(e.target.value); setUnknown(null); }} />
        <button className="primary" disabled={busy !== null}>{busy === "find" && reference.engine === "claude" ? "Claude is working" : "Show me the personas"}</button>
      </form>
      {unknown !== null && (
        <form className="panel form unknown" onSubmit={(e) => { e.preventDefault(); find(unknown, true); }}>
          <p>There is no starter set for this industry, and without a Claude key the planner cannot write one. You can begin with the roles that most companies have. On the next screen you can also get specific personas from any chat that you use.</p>
          <Field label="Industry"><input required value={unknown} onChange={(e) => setUnknown(e.target.value)} /></Field>
          <button className="primary" disabled={busy !== null}>Begin with common roles</button>
        </form>
      )}
      <section>
        <h2>{wide ? `In ${wide.name.toLowerCase()}` : "Your industries"}</h2>
        <div className="cards wide">
          {industries.map((i) => {
            const personas = reference.personas.filter((p) => p.industryId === i.id && !p.archived);
            const checked = personas.filter((p) => p.reviewedOn).length;
            return (
              <button key={i.id} type="button" className="panel choice" onClick={() => setIndustry(i.id)}>
                <b>{i.name}</b>
                <span>{personas.length ? personas.map((p) => p.name).join(", ") : "No personas yet"}</span>
                <small>{personas.length > 0 && `${checked} of ${personas.length} checked by you`}</small>
              </button>
            );
          })}
        </div>
      </section>
      {!wide && starters && starters.length > 0 && (
        <section>
          <h2>Ready to add</h2>
          <p className="muted">Each one has a first set of personas from general knowledge.</p>
          <div className="row chips">{starters.map((s) => <button key={s.id} type="button" title={s.summary} disabled={busy !== null} onClick={() => find(s.name)}>{s.name}</button>)}</div>
        </section>
      )}
    </Page>
  );
}

function Buyers({ industry }: { industry: T.Industry }) {
  const { reference, setIndustry } = useReference();
  const { data: library } = useData<Library>("/library");
  const wider = pathTo(reference.industries, industry.id).slice(0, -1).at(-1);
  const all = reference.personas.filter((p) => p.industryId === industry.id);
  const personas = all.filter((p) => !p.archived);
  const archived = all.filter((p) => p.archived);
  const checked = personas.filter((p) => p.reviewedOn).length;
  return (
    <Page
      title={`Who buys in ${industry.name.toLowerCase()}`}
      lead={<>{industry.summary} <Link to={`/industries/${industry.id}`}>About this industry</Link></>}
      actions={<><button type="button" onClick={() => setIndustry(wider?.id ?? "")}>Choose another industry</button><Link className="button" to="/personas/compare">Compare</Link></>}
    >
      <div className="stack">
        <Missing industry={industry} />
        <section>
          <div className="row between"><h2>Personas<span className="count">{personas.length}</span></h2>{personas.length > 0 && <small>{checked} of {personas.length} checked by you</small>}</div>
          {personas.length === 0 && <Empty>No personas yet. Use the question above.</Empty>}
          <div className="buyers">{personas.map((p) => <Buyer key={p.id} persona={p} people={library?.people[p.id] ?? 0} />)}</div>
        </section>
        {archived.length > 0 && <section><h2>Not relevant</h2><p className="links">{archived.map((p) => <Link key={p.id} to={`/personas/${p.id}`}>{p.name}</Link>)}</p></section>}
      </div>
    </Page>
  );
}

function Buyer({ persona: p, people }: { persona: T.Persona; people: number }) {
  const { reference, reloadReference } = useReference();
  const words = useWords();
  const { busy, run } = useAction();
  const offerings = reference.offerings.filter((o) => !o.archived && personasOf(o, [p], reference.industries).length > 0);
  const change = (patch: Partial<T.Persona>, done: string) => run("change", async () => { await call("PATCH", `/personas/${p.id}`, patch); await reloadReference(); return done; });
  return (
    <article className="panel buyer">
      <header className="row between">
        <h3><Link to={`/personas/${p.id}`}>{p.name}</Link> <small>{p.buyingRole}</small></h3>
        <small>{p.reviewedOn ? <span className="ok">Checked {fullDay(p.reviewedOn)}</span> : <span className="hold">Not checked yet</span>}{people > 0 && `. ${plural(people, "person", "people")} in your list`}</small>
      </header>
      <Titles titles={p.titles} />
      <Points persona={p} />
      <p><small>{words.Items} for them: </small>{offerings.length ? offerings.map((o, i) => <span key={o.id}>{i > 0 && ", "}<Link to={`/offerings/${o.id}`}>{o.name}</Link></span>) : <Link to={`/offerings/new?persona=${p.id}`}>Draft the first one</Link>}</p>
      <footer className="row">
        {!p.reviewedOn && <button type="button" disabled={busy !== null} onClick={() => change({}, `${p.name} is marked as right.`)}>This is right</button>}
        <Link className="button" to={`/personas/${p.id}`}>Develop</Link>
        <button type="button" className="quiet" disabled={busy !== null} onClick={() => change({ archived: true }, "Moved to Not relevant. Nothing new uses it.")}>Not relevant</button>
        <small>{ORIGIN[p.origin]}.</small>
      </footer>
    </article>
  );
}

export const Titles = ({ titles }: { titles: string[] }) => (titles.length === 0 ? null : <p className="titles"><small>Covers</small>{titles.map((t) => <span key={t}>{capital(t)}</span>)}</p>);
const SMALL = new Set(["of", "and", "the"]);
const CAPITALS = new Set(["it", "ai", "hr", "ceo", "bsa", "bsa/aml"]);
export const capital = (title: string) => title.split(" ").map((w, i) => (CAPITALS.has(w) ? w.toUpperCase() : i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");

function Points({ persona: p }: { persona: Pick<T.Persona, "problems" | "challenges" | "opportunities"> }) {
  return (
    <div className="three">
      {([["Pains", p.problems], ["Why they are hard to fix", p.challenges], ["Where you can help", p.opportunities]] as const).map(([title, items]) => (
        <div key={title}><h4>{title}</h4>{items.length ? <ul className="points">{items.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">Nothing yet</p>}</div>
      ))}
    </div>
  );
}

/** An answer costs money, so it stays while the app is open, also when the person visits another screen. */
const answers = new Map<string, T.Missing>();

function Missing({ industry }: { industry: T.Industry }) {
  const { reference, reloadReference } = useReference();
  const words = useWords();
  const { data: companies } = useData<{ name: string }[]>(`/companies?industry=${encodeURIComponent(industry.id)}`);
  const { busy, run } = useAction();
  const isClaude = reference.engine === "claude";
  const [examples, setExamples] = useState("");
  const [offer, setOffer] = useState("");
  const [answer, setAnswer] = useState(answers.get(industry.id) ?? null);
  const [pasted, setPasted] = useState("");
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const input = { industryId: industry.id, examples, offer };
  const show = (next: T.Missing | null) => {
    if (next) answers.set(industry.id, next);
    else answers.delete(industry.id);
    setAnswer(next);
  };
  const place = industry.name.toLowerCase();
  const TITLES: Partial<Record<T.Origin, string>> = { starter: `Specific to ${place}`, common: "Roles that many companies have", claude: `Suggested by Claude for ${place}`, chat: "From the answer that you pasted" };
  const groups = [...Map.groupBy(answer?.personas ?? [], (p) => p.origin)].map(([origin, personas]) => ({ origin, personas, title: TITLES[origin] ?? "" }));
  const drop = (persona: T.Candidate) => answer && show({ personas: answer.personas.filter((p) => p !== persona) });
  const keep = ({ origin, ...persona }: T.Candidate) => run("keep", async () => {
    await call("POST", "/personas/keep", { industryId: industry.id, origin, persona });
    show({ personas: answer!.personas.filter((p) => p.name !== persona.name) });
    await reloadReference();
    return `${persona.name} added.`;
  });
  const copy = () => run("copy", async () => {
    const made = await call<{ prompt: string }>("POST", "/personas/prompt", input);
    setPrompt(made.prompt);
    try {
      await navigator.clipboard.writeText(made.prompt);
    } catch {
      return "The browser did not allow a copy. Copy the text from the box.";
    }
    return "Question copied. Paste it into your chat.";
  });
  return (
    <section className="panel missing">
      <h2>Who am I missing?</h2>
      <form onSubmit={(e) => { e.preventDefault(); run("ask", async () => show(await call<T.Missing>("POST", "/personas/missing", input))); }}>
        <div className="pair">
          <Field label="Companies like these" hint={isClaude ? "Optional. Two or three names" : "Optional. Without a key, only the question that you copy below uses these"}>
            <input list="examples" value={examples} onChange={(e) => setExamples(e.target.value)} placeholder={companies?.slice(0, 2).map((c) => c.name).join(", ")} />
          </Field>
          <Field label="What you would sell them" hint={`Optional. Empty means all your ${words.items}`}><input value={offer} onChange={(e) => setOffer(e.target.value)} placeholder="For example, help with data and AI" /></Field>
        </div>
        <button className="primary" disabled={busy !== null}>{busy === "ask" && isClaude ? "Claude is working" : "Suggest personas"}</button>
      </form>
      {answer && (
        <div className="stack tight" aria-live="polite">
          {answer.personas.length === 0 && <p className="muted">Nobody else to suggest.</p>}
          {groups.map(({ origin, title, personas }) => (
            <section key={origin}>
              <h3>{title}</h3>
              {personas.map((p) => (
                <article key={p.name} className="candidate">
                  <header className="row between"><h4>{p.name} <small>{p.buyingRole}</small></h4><span className="row"><button type="button" className="primary" disabled={busy !== null} onClick={() => keep(p)}>Keep</button><button type="button" className="quiet" onClick={() => drop(p)}>Leave out</button></span></header>
                  <Titles titles={p.titles} />
                  <details><summary>{p.problems[0] ?? p.responsibilities}</summary><Points persona={p} /></details>
                </article>
              ))}
            </section>
          ))}
        </div>
      )}
      {!isClaude && (
        <details>
          <summary>Get personas specific to {industry.name.toLowerCase()} from Claude or another chat, without a key</summary>
          <div className="form">
            <p>Copy a question that has your industry, your current personas and the two fields above. Ask it in your chat, then paste the full answer here.</p>
            <button type="button" disabled={busy !== null} onClick={copy}>Copy the question</button>
            {prompt && <textarea readOnly aria-label="The question" rows={4} value={prompt} onFocus={(e) => e.target.select()} />}
            <Field label="The answer"><textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} /></Field>
            <button type="button" className="primary" disabled={busy !== null || !pasted.trim()} onClick={() => run("paste", async () => { show(await call<T.Missing>("POST", "/personas/paste", { industryId: industry.id, answer: pasted })); setPasted(""); })}>Read the answer</button>
          </div>
        </details>
      )}
      <details>
        <summary>Add one that you already know</summary>
        <form className="row" onSubmit={(e) => { e.preventDefault(); run("quick", async () => { const p = await call<T.Persona>("POST", "/personas/quick", { industryId: industry.id, name }); await reloadReference(); setName(""); return `${p.name} added. The planner filled in what it could.`; }); }}>
          <input required aria-label="Role or job title" placeholder="Role or job title" value={name} onChange={(e) => setName(e.target.value)} />
          <button disabled={busy !== null}>Add</button>
        </form>
      </details>
    </section>
  );
}
