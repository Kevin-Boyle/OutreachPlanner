import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { leaves, personasOf } from "../../shared/catalog.ts";
import type * as T from "../../shared/types.ts";
import { call } from "../api.ts";
import { Field, IndustryOptions, Page, plural, useAction, useReference } from "../ui.tsx";

const MAX_SHOWN = 200;
const HOW: Record<T.ImportRow["how"], string> = { title: "", close: "A similar title. Check it", claude: "Chosen by Claude. Check it", you: "Your choice", none: "No persona has this title" };

/** Reads a file of people, and shows the persona and the offerings for each one before anything is saved. */
export function ImportPeople() {
  const { reference, reloadReference, industryId } = useReference();
  const [params] = useSearchParams();
  const companyId = params.get("company") ?? undefined;
  const { busy, run } = useAction();
  const [preview, setPreview] = useState<T.ImportPreview | null>(null);
  const [left, setLeft] = useState<Set<number>>(new Set());
  const [remember, setRemember] = useState(true);
  const [done, setDone] = useState<{ added: number; companies: { id: string; name: string }[] } | null>(null);
  const possible = new Set(leaves(reference.industries).map((i) => i.id));
  const [companyIndustry, setCompanyIndustry] = useState<Record<string, string>>({});

  const read = (text: string) => run("read", async () => {
    const made = await call<T.ImportPreview>("POST", "/people/preview", { csv: text, companyId, ...(industryId ? { industryId } : {}) });
    setPreview(made);
    setLeft(new Set());
    setDone(null);
    const known = await call<T.Company[]>("GET", "/companies");
    setCompanyIndustry(Object.fromEntries(known.map((c) => [c.id, c.industryId])));
  });
  if (done) {
    return (
      <Page title={`${plural(done.added, "person", "people")} added`} actions={<Link className="button primary" to="/people">See your people</Link>}>
        {done.companies.length > 0 && (
          <section>
            <h2>No research yet</h2>
            <p className="muted">For these companies, the offerings come only from the persona. Add a source, and the planner can say why each person needs one now.</p>
            <ul className="list">{done.companies.map((c) => <li key={c.id}><Link to={`/companies/${c.id}?tab=sources`}>{c.name}</Link></li>)}</ul>
          </section>
        )}
      </Page>
    );
  }
  if (!preview) {
    return (
      <Page title="Import people" lead="Choose a CSV file, for example an export from LinkedIn Sales Navigator, a conference or your customer records. You see each person's persona before anything is saved.">
        <div className="form wide">
          <Field label="File" hint={`It needs a name and a title${companyId ? "" : ", and a company"}. Email, LinkedIn, location, industry and "do not contact" are optional.`}>
            <input type="file" accept=".csv,text/csv" disabled={busy !== null} onChange={async (e) => { const file = e.target.files?.[0]; if (file) read(await file.text()); }} />
          </Field>
        </div>
      </Page>
    );
  }

  const fresh = new Map(preview.newCompanies.map((c) => [c.name.toLowerCase(), c.industryId]));
  const industryOf = (r: T.ImportRow) => (r.companyId ? (companyIndustry[r.companyId] ?? null) : (fresh.get(r.company.toLowerCase()) ?? null));
  const chosen = preview.rows.filter((r) => !left.has(r.row));
  const open = preview.newCompanies.filter((c) => !c.industryId && chosen.some((r) => !r.companyId && r.company.toLowerCase() === c.name.toLowerCase()));
  /** People with the same title in the same industry get the same persona, so one correction is enough. */
  const setPersona = (row: T.ImportRow, personaId: string | null) => setPreview({
    ...preview,
    rows: preview.rows.map((r) => (r.title.toLowerCase() === row.title.toLowerCase() && industryOf(r) === industryOf(row) ? { ...r, personaId, how: personaId ? "you" : "none" } : r)),
  });
  /** Adds the suggested persona to the industry, and gives it to everybody whose title it covers. */
  const addSuggested = ({ origin, ...persona }: T.Candidate, industry: string) => run("persona", async () => {
    const { id } = await call<T.Persona>("POST", "/personas/keep", { industryId: industry, origin, persona });
    await reloadReference();
    setPreview({ ...preview, rows: preview.rows.map((r) => (!r.personaId && r.suggested?.name === persona.name && industryOf(r) === industry ? { ...r, personaId: id, how: "title" } : r)) });
    return `${persona.name} added to your personas.`;
  });
  /** A new industry changes which personas are possible, so the server looks at the titles again. */
  const setIndustry = (names: string[], id: string) => run("industry", async () => {
    const lower = new Set(names.map((n) => n.toLowerCase()));
    const newCompanies = preview.newCompanies.map((c) => (lower.has(c.name.toLowerCase()) ? { ...c, industryId: id } : c));
    const titles = [...new Set(preview.rows.filter((r) => !r.companyId && lower.has(r.company.toLowerCase())).map((r) => r.title))];
    const guesses = await call<{ title: string; personaId: string | null; how: T.ImportRow["how"]; suggested: T.Candidate | null }[]>("POST", "/people/titles", { titles, industryId: id });
    const byTitle = new Map(guesses.map((g) => [g.title, g]));
    setPreview({ ...preview, newCompanies, rows: preview.rows.map((r) => {
      const guess = !r.companyId && lower.has(r.company.toLowerCase()) ? byTitle.get(r.title) : undefined;
      return guess ? { ...r, personaId: guess.personaId, how: guess.how, suggested: guess.suggested } : r;
    }) });
  });
  const save = () => run("save", async () => {
    const names = new Set(chosen.filter((r) => !r.companyId).map((r) => r.company.toLowerCase()));
    const result = await call<NonNullable<typeof done>>("POST", "/people/import", {
      rows: chosen, remember, newCompanies: preview.newCompanies.filter((c) => names.has(c.name.toLowerCase())).map(({ name, industryId: id }) => ({ name, industryId: id })),
    });
    await reloadReference();
    setDone(result);
  });
  const unlinked = chosen.filter((r) => !r.personaId).length;
  return (
    <Page
      title="Check the personas"
      lead={`${plural(chosen.length, "person", "people")} to add. ${unlinked ? `${unlinked} without a persona.` : "Everybody has a persona."} One change applies to everybody with the same title in that industry.`}
      actions={<><button type="button" onClick={() => setPreview(null)}>Choose another file</button><button type="button" className="primary" disabled={busy !== null || chosen.length === 0 || open.length > 0} onClick={save}>Add {plural(chosen.length, "person", "people")}</button></>}
    >
      <div className="stack">
        {preview.newCompanies.length > 0 && (
          <section>
            <h2>New companies</h2>
            <p className="muted">These are not in your list. The planner adds them. Say which industry each one is in, because that decides the possible personas.</p>
            {open.length > 1 && <label className="row">Set all {open.length} to <select value="" disabled={busy !== null} onChange={(e) => setIndustry(open.map((c) => c.name), e.target.value)}><option value="">Choose</option><IndustryOptions only={(i) => possible.has(i.id)} /></select></label>}
            <ul className="list">{preview.newCompanies.slice(0, MAX_SHOWN).map((c) => (
              <li key={c.name}><b>{c.name}</b>
                <select aria-label={`Industry of ${c.name}`} value={c.industryId ?? ""} disabled={busy !== null} onChange={(e) => e.target.value && setIndustry([c.name], e.target.value)}><option value="">Choose an industry</option><IndustryOptions only={(i) => possible.has(i.id)} /></select>
                <span className="muted">{plural(c.people, "person", "people")}</span></li>
            ))}</ul>
          </section>
        )}
        <section>
          <h2>People</h2>
          {preview.rows.length > MAX_SHOWN && <p className="muted">The first {MAX_SHOWN} of {preview.rows.length} are here. The people without a sure persona come first.</p>}
          <div className="scroll"><table className="import">
            <thead><tr><th><span className="hidden">Add</span></th><th>Person</th><th>Persona</th><th>What to offer</th></tr></thead>
            <tbody>{[...preview.rows].sort((a, b) => Number(a.how === "title") - Number(b.how === "title")).slice(0, MAX_SHOWN).map((r) => {
              const industry = industryOf(r);
              return (
                <tr key={r.row} className={left.has(r.row) ? "held" : ""}>
                  <td><input type="checkbox" aria-label={`Add ${r.name}`} checked={!left.has(r.row)} onChange={(e) => { const next = new Set(left); if (e.target.checked) next.delete(r.row); else next.add(r.row); setLeft(next); }} /></td>
                  <td><b>{r.name}</b><small>{r.title}, {r.company}</small>{r.optedOut && <small className="hold">Do not contact</small>}</td>
                  <td>{industry ? (
                    <select aria-label={`Persona of ${r.name}`} value={r.personaId ?? ""} onChange={(e) => setPersona(r, e.target.value || null)}><option value="">No persona</option>{reference.personas.filter((p) => p.industryId === industry && (!p.archived || p.id === r.personaId)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                  ) : <span className="hold">Choose the industry of the company first</span>}
                    {industry && HOW[r.how] && <small className={r.how === "you" ? "" : "hold"}>{HOW[r.how]}</small>}
                    {industry && !r.personaId && r.suggested && <button type="button" className="suggest" disabled={busy !== null} onClick={() => addSuggested(r.suggested!, industry)}>Add {r.suggested.name}</button>}</td>
                  <td><Offers row={r} preview={preview} /></td>
                </tr>
              );
            })}</tbody>
          </table></div>
          <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Remember these titles, so that the next file needs fewer corrections</label>
        </section>
        {preview.skipped.length > 0 && (
          <section>
            <h2>Left out</h2>
            <ul className="plain">{preview.skipped.slice(0, MAX_SHOWN).map((s) => <li key={s.row}><small>Row {s.row}: {s.reason}</small></li>)}</ul>
          </section>
        )}
      </div>
    </Page>
  );
}

/** Research about the company comes first. Without it, the persona alone decides. */
function Offers({ row, preview }: { row: T.ImportRow; preview: T.ImportPreview }) {
  const { reference } = useReference();
  const persona = reference.personas.find((p) => p.id === row.personaId);
  if (!persona) return <span className="muted">Not known</span>;
  const match = preview.matches.filter((m) => m.companyId === row.companyId && m.personaId === persona.id).sort((a, b) => Number(b.status === "accepted") - Number(a.status === "accepted") || b.fit - a.fit)[0];
  if (match) return <>{reference.offerings.find((o) => o.id === match.offeringId)?.name}<small>From research on {row.company}. {match.problem}</small></>;
  const offerings = reference.offerings.filter((o) => !o.archived && personasOf(o, [persona], reference.industries).length > 0).slice(0, 3);
  if (offerings.length === 0) return <span className="muted">Nothing for this persona yet</span>;
  return <>{offerings.map((o) => o.name).join(", ")}<small>{row.companyId && preview.researched.includes(row.companyId) ? `Usual for this persona. The research on ${row.company} does not show the need` : "Usual for this persona. No research on the company yet"}</small></>;
}
