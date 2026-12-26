import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { leaves } from "../../shared/catalog.ts";
import type * as T from "../../shared/types.ts";
import { type CompanyView, type PassageView, type Reference, call, useData } from "../api.ts";
import { Dialog, Empty, Field, Fit, IndustryOptions, Loading, Page, Quote, dollars, fullDay, plural, shortDay, useAction, useReference } from "../ui.tsx";
import { AddPerson, ImportPeople, PeopleTable } from "./People.tsx";

const TABS = ["research", "matches", "news", "people", "sources"] as const;
const STAGE: Record<T.JointStage, string> = { idea: "Joint idea", agreed: "Joint offer agreed", selling: "Selling together" };
type Tab = (typeof TABS)[number];
const STATUS: Record<T.StatementStatus, string> = { stated: "Company says", reported: "Others report", inferred: "Our reading" };

export function Company() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useData<CompanyView>(`/companies/${id}`);
  const { reference, reloadReference } = useReference();
  const { busy, run } = useAction();
  const [editing, setEditing] = useState(false);
  const [shown, setShown] = useState<T.Evidence | null>(null);
  if (!data) return <Loading error={error} />;

  const tab: Tab = TABS.find((t) => t === params.get("tab")) ?? "research";
  const { company, statements, matches, sources, people } = data;
  const show = (tab: Tab) => setParams({ tab }, { replace: true });

  const research = () =>
    run("research", async () => {
      const found = await call<{ statements: number; signals: number; discarded: number }>("POST", `/companies/${id}/research`);
      const matched = await call<{ matches: number; discarded: number }>("POST", `/companies/${id}/match`);
      await Promise.all([reload(), reloadReference()]);
      setShown(null);
      const discarded = found.discarded + matched.discarded;
      return `${plural(found.statements, "statement")}, ${plural(found.signals, "event")} and ${plural(matched.matches, "match", "matches")} to review.${
        discarded ? ` ${plural(discarded, "item was", "items were")} discarded because the quote was not in the source.` : ""
      }`;
    });

  return (
    <Page
      title={company.name}
      lead={<>{company.about && <>{company.about}<br /></>}{reference.industries.find((i) => i.id === company.industryId)?.name}, {company.location || "location not known"} <button type="button" className="link" onClick={() => setEditing(true)}>Edit</button></>}
      actions={
        sources.length > 0 && (
          <div className="right">
            <button type="button" className={statements.length ? "" : "primary"} disabled={busy !== null} onClick={() => (statements.length === 0 || confirm("Research again? This replaces the statements, the events and the matches you did not accept.")) && research()}>
              {busy === "research" ? "Reading the sources" : statements.length ? "Research again" : "Research this company"}
            </button>
            <small>{data.estimateUsd === null ? "Keyword search, no cost" : `About ${dollars(data.estimateUsd)}`}</small>
          </div>
        )
      }
    >
      {editing && <EditCompany company={company} onClose={() => setEditing(false)} onSaved={reload} />}
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={t === tab} onClick={() => show(t)}>
            {t.charAt(0).toUpperCase() + t.slice(1)}
            <span className="count">{{ research: statements.length, matches: matches.filter((m) => m.offeringId).length, news: data.findings.filter((f) => f.status === "new").length, people: people.length, sources: sources.length }[t]}</span>
          </button>
        ))}
      </div>

      {tab === "people" ? (
        <CompanyPeople company={company} people={people} reload={reload} />
      ) : tab === "news" ? (
        <News data={data} reload={reload} />
      ) : tab === "sources" ? (
        <Sources company={company} sources={sources} passages={data.passages} reload={reload} />
      ) : sources.length === 0 ? (
        <Empty>No sources yet. <button type="button" className="link" onClick={() => show("sources")}>Add the first source</button>, such as a strategic plan, an annual report or a news article.</Empty>
      ) : (
        <div className="with-reader">
          <div className="stack">
            {tab === "research" ? (
              <Research data={data} onShow={setShown} />
            ) : (
              <Matches data={data} reference={reference} onShow={setShown} reload={reload} />
            )}
          </div>
          <Reader passages={data.passages} sources={sources} shown={shown} />
        </div>
      )}
    </Page>
  );
}

function Research({ data, onShow }: { data: CompanyView; onShow: (e: T.Evidence) => void }) {
  const { reference } = useReference();
  const { statements, signals, unmet } = data;
  if (statements.length === 0) return <Empty>The sources are saved. Research has not been done yet.</Empty>;
  const topics = [...new Set(statements.map((s) => s.topic))];
  return (
    <>
      <section>
        <h2>Reasons to write now</h2>
        {signals.length === 0 && <Empty>No recent event was found.</Empty>}
        <ul className="signals">
          {signals.map((s) => (
            <li key={s.id}>
              <time dateTime={s.happenedOn}>{shortDay(s.happenedOn)}</time>
              <div>
                <h3>{s.title}</h3>
                <p>{s.summary}</p>
                <Quote onClick={() => onShow(s.evidence)}>{s.evidence.quote}</Quote>
                <small>
                  {s.expiresOn > reference.today ? `Current until ${shortDay(s.expiresOn)}. ` : "Too old to mention. "}
                  Affects {s.departments.join(", ").toLowerCase() || "no named department"}.
                  {unmet.includes(s.id) && <b> No offering covers this.</b>}
                </small>
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>What the sources say</h2>
        {topics.map((topic) => (
          <div key={topic} className="topic">
            <h3>{topic}</h3>
            <ul>
              {statements.filter((s) => s.topic === topic).map((s) => (
                <li key={s.id}>
                  <button type="button" className="statement" onClick={() => onShow(s.evidence)}>
                    {s.text}
                    <span className={`status ${s.status}`}>{STATUS[s.status]}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </>
  );
}

function Matches({ data, reference, onShow, reload }: { data: CompanyView; reference: Reference; onShow: (e: T.Evidence) => void; reload: () => Promise<void> }) {
  const { busy, run } = useAction();
  if (data.matches.length === 0) return <Empty>No matches yet. Research this company first.</Empty>;
  const decide = (match: T.Match, status: T.MatchStatus) =>
    run(match.id, async () => {
      await call("PATCH", `/matches/${match.id}`, { status });
      await reload();
    });
  const roles = reference.personas.filter((p) => data.matches.some((m) => m.personaId === p.id && m.offeringId));
  const none = data.matches.filter((m) => m.offeringId === null && !roles.some((p) => p.id === m.personaId));
  return (
    <>
      {roles.map((persona) => (
        <section key={persona.id} className="role">
          <h2>{persona.name} <small>{persona.buyingRole}</small></h2>
          {data.matches.filter((m) => m.personaId === persona.id && m.offeringId).map((match) => {
            const offering = reference.offerings.find((o) => o.id === match.offeringId);
            const signal = data.signals.find((s) => s.id === match.signalId);
            const joints = reference.joints.filter((j) => j.offeringId === match.offeringId).map((joint) => ({
              joint, partner: reference.partners.find((p) => p.id === joint.partnerId)!, named: data.partners.find((p) => p.partnerId === joint.partnerId),
            }));
            return (
              <article key={match.id} className={`match ${match.status}`}>
                <header>
                  <h3>{offering?.name}</h3>
                  <Fit value={match.fit} />
                </header>
                {match.problem && <p>{match.problem}</p>}
                <dl>
                  <dt>Why this role</dt><dd>{match.reason}</dd>
                  {signal && <><dt>Why now</dt><dd>{signal.title}, {shortDay(signal.happenedOn)}</dd></>}
                  <dt>Case against</dt><dd>{match.counter}</dd>
                  {joints.length > 0 && (
                    <><dt>Partners</dt><dd>{joints.map(({ joint, partner, named }) => (
                      <span key={joint.id} className="partner">
                        <Link to="/offerings?view=partners">{partner.name}</Link>, {STAGE[joint.stage].toLowerCase()}. {named && <button type="button" className="link" onClick={() => onShow(named.evidence)}>This company's sources name them</button>}
                      </span>
                    ))}</dd></>
                  )}
                </dl>
                {match.evidence.map((e) => <Quote key={e.quote} onClick={() => onShow(e)}>{e.quote}</Quote>)}
                <footer>
                  {match.status === "accepted" ? (
                    <><span className="ok">Accepted</span><button type="button" className="quiet" disabled={busy !== null} onClick={() => decide(match, "proposed")}>Undo</button></>
                  ) : match.status === "rejected" ? (
                    <><span className="muted">Rejected</span><button type="button" className="quiet" disabled={busy !== null} onClick={() => decide(match, "proposed")}>Undo</button></>
                  ) : (
                    <>
                      <button type="button" className="primary" disabled={busy !== null} onClick={() => decide(match, "accepted")}>Accept</button>
                      <button type="button" disabled={busy !== null} onClick={() => decide(match, "rejected")}>Reject</button>
                    </>
                  )}
                  {match.madeBy === "keywords" && <small>Found by keywords. Read the quotes before you accept.</small>}
                </footer>
              </article>
            );
          })}
        </section>
      ))}
      {none.length > 0 && (
        <section>
          <h2>Roles with no good match</h2>
          <ul className="list">
            {none.map((m) => (
              <li key={m.id}>
                <b>{reference.personas.find((p) => p.id === m.personaId)?.name}</b>
                <span>{m.reason}</span>
                {m.evidence[0] && <button type="button" className="quiet" onClick={() => onShow(m.evidence[0]!)}>Show source</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Shows the saved source with the quoted words marked, so a person can check each statement in its context. */
function Reader({ passages, sources, shown }: { passages: PassageView[]; sources: T.Source[]; shown: T.Evidence | null }) {
  const mark = useRef<HTMLElement>(null);
  const box = useRef<HTMLElement>(null);
  const first = passages.find((p) => p.id === shown?.passageId) ?? passages[0];
  const source = sources.find((s) => s.id === first?.sourceId);
  useEffect(() => {
    const [target, area] = [mark.current, box.current];
    if (!target || !area) return;
    area.scrollTo({ top: target.offsetTop - area.clientHeight / 3, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    if (area.getBoundingClientRect().top > innerHeight || area.getBoundingClientRect().bottom < 0) area.scrollIntoView({ block: "nearest" });
  }, [shown]);
  if (!source) return null;
  return (
    <aside className="reader" ref={box} aria-label="Source" tabIndex={0}>
      <header>
        <small>{source.kind === "pasted" ? "Pasted text" : source.kind.charAt(0).toUpperCase() + source.kind.slice(1)}{source.publishedOn && `, ${fullDay(source.publishedOn)}`}</small>
        <h2>{source.title}</h2>
        {!shown && <p className="hint">Select a statement or a quote to see it here.</p>}
      </header>
      {passages.filter((p) => p.sourceId === source.id).map((p) => {
        const parts = p.id === shown?.passageId ? splitAt(p.text, shown.quote) : null;
        return (
          <p key={p.id}>
            {parts ? <>{parts[0]}<mark ref={mark}>{parts[1]}</mark>{parts[2]}</> : p.text}
          </p>
        );
      })}
    </aside>
  );
}

/** Finds the quote in the passage. Quote marks, dashes and spaces can be different, so it does not compare them exactly. */
function splitAt(text: string, quote: string): [string, string, string] | null {
  const pattern = quote.trim().split(/\s+/).map((word) =>
    word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]').replace(/[-‐-―]/g, "[-‐-―]"),
  ).join("\\s+");
  const found = new RegExp(pattern).exec(text);
  return found && [text.slice(0, found.index), found[0], text.slice(found.index + found[0].length)];
}

function EditCompany({ company, onClose, onSaved }: { company: T.Company; onClose: () => void; onSaved: () => Promise<void> }) {
  const { busy, run } = useAction();
  const { reference } = useReference();
  const [form, setForm] = useState({ name: company.name, about: company.about, location: company.location, industryId: company.industryId });
  const choices = leaves(reference.industries);
  const input = (key: keyof typeof form) => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  return (
    <Dialog title="Edit company" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run("edit", async () => { await call("PATCH", `/companies/${company.id}`, form); await onSaved(); onClose(); return "Saved."; }); }}>
        <Field label="Name"><input required {...input("name")} /></Field>
        <Field label="Short description"><input {...input("about")} /></Field>
        <Field label="Location" hint="City and state of the head office"><input {...input("location")} /></Field>
        <Field label="Industry" hint="If you change it, the matches are removed and each person gets a persona from the new industry.">
          <select value={form.industryId} onChange={(e) => setForm({ ...form, industryId: e.target.value })}>
            <IndustryOptions only={(i) => choices.includes(i) || i.id === company.industryId} />
          </select>
        </Field>
        <button className="primary" disabled={busy !== null}>Save</button>
      </form>
    </Dialog>
  );
}

function News({ data, reload }: { data: CompanyView; reload: () => Promise<void> }) {
  const { reference, reloadReference } = useReference();
  const { busy, run } = useAction();
  const [openId, setOpenId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [cik, setCik] = useState(data.company.cik);
  const { company, findings } = data;
  const accepted = data.matches.filter((m) => m.status === "accepted" && m.offeringId);
  const check = () =>
    run("news", async () => {
      const { added, problems } = await call<{ added: number; problems: string[] }>("POST", `/companies/${company.id}/news`);
      await Promise.all([reload(), reloadReference()]);
      if (problems.length) throw new Error(problems.join(" "));
      return added ? `${plural(added, "new item")}.` : "Nothing new.";
    });
  const open = (f: T.Finding) => {
    const roles = reference.industries.find((i) => i.id === company.industryId)?.events.find((e) => e.name === f.event)?.personaIds ?? [];
    setChosen(accepted.filter((m) => roles.includes(m.personaId)).map((m) => m.id));
    setOpenId(f.id);
  };
  return (
    <>
      <div className="row between">
        <button type="button" className={findings.length ? "" : "primary"} disabled={busy !== null} onClick={check}>{busy === "news" ? "Searching" : "Check for news"}</button>
        <form className="row" onSubmit={(e) => { e.preventDefault(); run("cik", async () => { await call("PATCH", `/companies/${company.id}`, { cik }); await reload(); return "Saved."; }); }}>
          <label className="row">SEC number (CIK)<input className="short" inputMode="numeric" value={cik} onChange={(e) => setCik(e.target.value)} /></label>
          {cik !== company.cik && <button disabled={busy !== null}>Save</button>}
        </form>
      </div>
      {findings.length === 0 && <Empty>The planner searches the last 60 days of news for headlines with this name. For a public company, add its SEC number to include Form 8-K filings.</Empty>}
      <ul className="findings">
        {findings.map((f) => (
          <li key={f.id} className={f.status}>
            <div>
              <a href={f.url} target="_blank" rel="noreferrer">{f.title}</a>
              <small>{f.publisher}, {fullDay(f.publishedOn)}{f.event && `. ${f.event}`}</small>
            </div>
            {f.status === "new" && openId !== f.id && (
              <div className="row">
                <button type="button" disabled={busy !== null} onClick={() => open(f)}>Use as a reason to write</button>
                <button type="button" className="quiet" disabled={busy !== null} onClick={() => run(f.id, async () => { await call("POST", `/findings/${f.id}/dismiss`); await reload(); })}>Dismiss</button>
              </div>
            )}
            {openId === f.id && (
              <form onSubmit={(e) => { e.preventDefault(); run(f.id, async () => { await call("POST", `/findings/${f.id}/use`, { matchIds: chosen }); setOpenId(null); await reload(); return "Saved as a reason to write."; }); }}>
                <fieldset>
                  <legend>Which matches does this support?</legend>
                  {accepted.length === 0 && <p className="muted">No match is accepted yet. The item is saved as an event that no offering covers.</p>}
                  {accepted.map((m) => (
                    <label key={m.id} className="check">
                      <input type="checkbox" checked={chosen.includes(m.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, m.id] : chosen.filter((x) => x !== m.id))} />
                      {reference.offerings.find((o) => o.id === m.offeringId)?.name} for the {reference.personas.find((p) => p.id === m.personaId)?.name.toLowerCase()}
                    </label>
                  ))}
                </fieldset>
                <div className="row"><button className="primary" disabled={busy !== null}>Save</button><button type="button" onClick={() => setOpenId(null)}>Cancel</button></div>
              </form>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function CompanyPeople({ company, people, reload }: { company: T.Company; people: T.Ranked[]; reload: () => Promise<void> }) {
  const [open, setOpen] = useState<"add" | "import" | null>(null);
  return (
    <>
      <div className="row"><button type="button" onClick={() => setOpen("add")}>Add person</button><button type="button" onClick={() => setOpen("import")}>Import a CSV file</button></div>
      {people.length ? <PeopleTable people={people} reload={reload} /> : <Empty>No people at this company yet.</Empty>}
      {open === "add" && <AddPerson companyId={company.id} onClose={() => setOpen(null)} onAdded={reload} />}
      {open === "import" && <ImportPeople companyId={company.id} onClose={() => setOpen(null)} onAdded={reload} />}
    </>
  );
}

function Sources({ company, sources, passages, reload }: { company: T.Company; sources: T.Source[]; passages: PassageView[]; reload: () => Promise<void> }) {
  const [open, setOpen] = useState<"paste" | "sec" | "nonprofit" | null>(null);
  const { busy, run } = useAction();
  const done = async () => {
    setOpen(null);
    await reload();
  };
  return (
    <>
      <div className="row">
        <button type="button" className={sources.length ? "" : "primary"} onClick={() => setOpen("paste")}>Paste text</button>
        <button type="button" onClick={() => setOpen("nonprofit")}>Get nonprofit filings</button>
        <button type="button" onClick={() => setOpen("sec")}>Get the latest 10-K</button>
      </div>
      {sources.length === 0 && <Empty>Save the documents that show what this company plans and struggles with. Every statement in the research links back to them.</Empty>}
      <ul className="list">
        {sources.map((s) => (
          <li key={s.id}>
            {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : <b>{s.title}</b>}
            <span>{plural(passages.filter((p) => p.sourceId === s.id).length, "passage")}, {s.publishedOn ? `published ${fullDay(s.publishedOn)}` : "no date"}</span>
            <button type="button" className="quiet" disabled={busy !== null} onClick={() => run(s.id, async () => { await call("DELETE", `/sources/${s.id}`); await reload(); return "Source removed."; })}>Remove</button>
          </li>
        ))}
      </ul>
      {open === "paste" && <PasteSource company={company} onClose={() => setOpen(null)} onDone={done} />}
      {open === "sec" && <SecSource company={company} onClose={() => setOpen(null)} onDone={done} />}
      {open === "nonprofit" && <NonprofitSource company={company} onClose={() => setOpen(null)} onDone={done} />}
    </>
  );
}

interface SourceForm { company: T.Company; onClose: () => void; onDone: () => Promise<void> }

function PasteSource({ company, onClose, onDone }: SourceForm) {
  const { busy, run } = useAction();
  const [form, setForm] = useState({ title: "", kind: "news", url: "", publishedOn: "", text: "" });
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  return (
    <Dialog title="Paste text" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run("save", async () => { await call("POST", `/companies/${company.id}/sources`, { ...form, publishedOn: form.publishedOn || null }); await onDone(); return "Source saved."; }); }}>
        <Field label="Title"><input required autoFocus value={form.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <div className="pair">
          <Field label="Kind">
            <select value={form.kind} onChange={(e) => set({ kind: e.target.value })}>
              <option value="news">News</option><option value="plan">Plan</option><option value="filing">Filing</option><option value="website">Website</option><option value="pasted">Other</option>
            </select>
          </Field>
          <Field label="Published on" hint="An event needs a date"><input type="date" value={form.publishedOn} onChange={(e) => set({ publishedOn: e.target.value })} /></Field>
        </div>
        <Field label="Link" hint="Optional"><input type="url" value={form.url} onChange={(e) => set({ url: e.target.value })} /></Field>
        <Field label="Text"><textarea required rows={10} value={form.text} onChange={(e) => set({ text: e.target.value })} /></Field>
        <button className="primary" disabled={busy !== null}>Save source</button>
      </form>
    </Dialog>
  );
}

function SecSource({ company, onClose, onDone }: SourceForm) {
  const { busy, run } = useAction();
  const [ticker, setTicker] = useState("");
  return (
    <Dialog title="Get the latest 10-K" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run("sec", async () => { await call("POST", `/companies/${company.id}/sources/sec`, { company: ticker }); await onDone(); return "10-K saved."; }); }}>
        <p>The planner saves the business and results sections from SEC EDGAR.</p>
        <Field label="Ticker or CIK number"><input required autoFocus value={ticker} onChange={(e) => setTicker(e.target.value)} /></Field>
        <button className="primary" disabled={busy !== null}>{busy ? "Getting the filing" : "Get filing"}</button>
      </form>
    </Dialog>
  );
}

function NonprofitSource({ company, onClose, onDone }: SourceForm) {
  const { busy, run } = useAction();
  const [name, setName] = useState(company.name);
  const [hits, setHits] = useState<{ ein: string; name: string; place: string }[] | null>(null);
  return (
    <Dialog title="Get nonprofit filings" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); run("search", async () => setHits(await call("GET", `/nonprofits?q=${encodeURIComponent(name)}`))); }}>
        <p>The planner saves up to five years of Form 990 figures from ProPublica Nonprofit Explorer. A health system can file under several numbers, so check the years after you save.</p>
        <Field label="Legal name"><input required autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <button className="primary" disabled={busy !== null}>Search</button>
      </form>
      {hits?.length === 0 && <Empty>No organization has that name. Try a shorter name.</Empty>}
      <ul className="list">
        {hits?.map((h) => (
          <li key={h.ein}>
            <b>{h.name}</b><span>{h.place}, EIN {h.ein.slice(0, 2)}-{h.ein.slice(2)}</span>
            <button type="button" disabled={busy !== null} onClick={() => run(h.ein, async () => { await call("POST", `/companies/${company.id}/sources/nonprofit`, { ein: h.ein }); await onDone(); return "Filings saved."; })}>Use this one</button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
