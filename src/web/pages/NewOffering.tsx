import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type * as T from "../../shared/types.ts";
import { call } from "../api.ts";
import { Empty, Field, Page, PracticeOptions, RolePicker, useAction, useReference, useWords } from "../ui.tsx";

type Draft = T.Proposal & { chosen: string[] };

/** Makes an offering from one sentence. The person corrects a draft and does not fill in a form. */
export function NewOffering() {
  const { reference, reloadReference, industryId } = useReference();
  const words = useWords();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { busy, run } = useAction();
  const persona = reference.personas.find((p) => p.id === params.get("persona"));
  const scope = persona?.industryId ?? industryId;
  const [text, setText] = useState(params.get("problem") ?? "");
  const [draft, setDraft] = useState<Draft | null>(null);
  const isClaude = reference.engine === "claude";
  const nameOf = (id: string) => reference.industries.find((i) => i.id === id)?.name ?? "";
  const make = () => run("draft", async () => {
    const made = await call<T.Proposal>("POST", "/offerings/propose", { text, ...(scope ? { industryId: scope } : {}) });
    // The person came from this persona, so it is always a buyer.
    const buyers = persona && !made.buyers.some((b) => b.personaId === persona.id) ? [{ personaId: persona.id, why: "You started from this persona." }, ...made.buyers] : made.buyers;
    setDraft({ ...made, buyers, practiceId: params.get("group") ?? made.practiceId, chosen: buyers.map((b) => b.personaId) });
  });
  const save = (d: Draft) => run("save", async () => {
    const industryIds = [...new Set(d.chosen.map((id) => reference.personas.find((p) => p.id === id)!.industryId))];
    const { name, problem, practiceId, signs, keywords, poorFit, useful, question } = d;
    const saved = await call<T.Offering>("POST", "/offerings", { name, problem, practiceId, signs, keywords, poorFit, useful, question, industryIds, personaIds: d.chosen, kinds: [], proof: [], size: "", archived: false });
    if (d.partnerId) await call("POST", "/joints", { partnerId: d.partnerId, offeringId: saved.id, stage: "idea", ours: "", theirs: "" });
    await reloadReference();
    navigate(`/offerings/${saved.id}`, { replace: true });
    return "Saved. You can develop it here.";
  });
  return (
    <Page title={`New ${words.item}`} lead={persona ? <>For the <Link to={`/personas/${persona.id}`}>{persona.name}</Link> in {nameOf(persona.industryId).toLowerCase()}.</> : scope ? `For ${nameOf(scope).toLowerCase()}. Choose "All industries" in the menu to look wider.` : undefined}>
      <form className="wide" onSubmit={(e) => { e.preventDefault(); make(); }}>
        <Field label="What do you do for a client? One sentence is enough.">
          <textarea required autoFocus rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example, we help hospitals cut the time that nurses spend on documentation" />
        </Field>
        <button className={draft ? "" : "primary"} disabled={busy !== null}>{busy === "draft" && isClaude ? "Claude is drafting" : draft ? "Draft again" : "Draft it for me"}</button>
      </form>
      {draft && (
        <form className="panel form wide draft" onSubmit={(e) => { e.preventDefault(); save(draft); }}>
          <Field label="Name"><input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
          <Field label="Problem it solves"><textarea required rows={2} value={draft.problem} onChange={(e) => setDraft({ ...draft, problem: e.target.value })} /></Field>
          <div className="pair">
            <Field label={`Comes from this ${words.group}`}>
              <select value={draft.practiceId ?? ""} onChange={(e) => setDraft({ ...draft, practiceId: e.target.value || null })}><option value="">Decide later</option><PracticeOptions /></select>
            </Field>
            {reference.partners.length > 0 && (
              <Field label="Sold with a partner">
                <select value={draft.partnerId ?? ""} onChange={(e) => setDraft({ ...draft, partnerId: e.target.value || null })}><option value="">No partner</option>{reference.partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              </Field>
            )}
          </div>
          <section>
            <h2>Who probably has this problem</h2>
            {draft.buyers.length === 0 ? <Empty>No persona uses the words of this sentence. Describe the problem in more detail, or choose personas below.</Empty> : (
              <ul className="proposed">{draft.buyers.map(({ personaId, why }) => {
                const p = reference.personas.find((x) => x.id === personaId)!;
                return (
                  <li key={personaId}><label>
                    <input type="checkbox" checked={draft.chosen.includes(personaId)} onChange={(e) => setDraft({ ...draft, chosen: e.target.checked ? [...draft.chosen, personaId] : draft.chosen.filter((x) => x !== personaId) })} />
                    <span><b>{p.name}</b>, {nameOf(p.industryId).toLowerCase()}<small>{why}</small></span>
                  </label></li>
                );
              })}</ul>
            )}
            <details><summary>Choose somebody else</summary><RolePicker label="Personas" value={draft.chosen} onChange={(chosen) => setDraft({ ...draft, chosen })} /></details>
          </section>
          {draft.needs.length > 0 && (
            <section>
              <h2>Your research may show this need</h2>
              <ul className="points">{draft.needs.map((n) => <li key={n.companyId + n.text}><Link to={`/companies/${n.companyId}`}>{n.company}</Link>. {n.text}</li>)}</ul>
            </section>
          )}
          <button className="primary" disabled={busy !== null}>Save</button>
        </form>
      )}
    </Page>
  );
}
