import { useState } from "react";
import type * as T from "../../shared/types.ts";
import { call } from "../api.ts";
import { Field, Page, useAction, useReference } from "../ui.tsx";

const WEIGHTS: [keyof T.Weights, string][] = [["fit", "Offering fit"], ["reason", "Reason to write now"], ["influence", "Influence"], ["relationship", "Relationship"], ["reachability", "Reachability"]];

export function Setup() {
  const { reference } = useReference();
  return (
    <Page title="Setup" lead="What your firm sells, how you write, and the limits the planner must respect.">
      <p className="connection">
        {reference.mailAddress ? <><b>Mail is connected</b> as {reference.mailAddress}. An email leaves only when you select "Send now".</> : <><b>Mail is not connected.</b> Add MAIL_USER and MAIL_PASSWORD to the .env file, then start the planner again.</>}
      </p>
      <SettingsForm initial={reference.settings} />
      <Offerings />
      <section>
        <h2>Roles in {reference.industries.map((i) => i.name.toLowerCase()).join(" and ")}</h2>
        <p className="muted">These come from the files in the packs folder.</p>
        <div className="cards">
          {reference.personas.map((p) => (
            <article key={p.id} className="panel">
              <h3>{p.name} <small>{p.buyingRole}</small></h3>
              <p>{p.responsibilities}</p>
              <small>Measured on {p.measures.join(", ").toLowerCase()}</small>
            </article>
          ))}
        </div>
      </section>
    </Page>
  );
}

function SettingsForm({ initial }: { initial: T.Settings }) {
  const { reloadReference } = useReference();
  const { busy, run } = useAction();
  const [form, setForm] = useState(initial);
  const text = (key: "senderName" | "senderFirm" | "senderEmail" | "postalAddress" | "writingNotes" | "writingSamples") => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  const number = (key: "emailsPerDay" | "peoplePerCompany" | "quietDays" | "monthlyLimitUsd") => ({ type: "number", min: 0, value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: Number(e.target.value) }) });
  const total = Object.values(form.weights).reduce((a, b) => a + b, 0);
  return (
    <form className="setup" onSubmit={(e) => { e.preventDefault(); run("save", async () => { await call("PATCH", "/settings", form); await reloadReference(); return "Settings saved."; }); }}>
      <fieldset>
        <legend>You</legend>
        <div className="pair"><Field label="Name"><input {...text("senderName")} /></Field><Field label="Firm"><input {...text("senderFirm")} /></Field></div>
        <Field label="Postal address" hint="US law requires it in commercial email. It appears at the end of each email."><input {...text("postalAddress")} /></Field>
        <Field label="How you write"><textarea rows={3} {...text("writingNotes")} /></Field>
        <Field label="Examples of your own messages" hint="Optional. Claude uses them to match your style."><textarea rows={3} {...text("writingSamples")} /></Field>
      </fieldset>
      <fieldset>
        <legend>Score</legend>
        {WEIGHTS.map(([key, label]) => (
          <label key={key} className="weight"><span>{label}</span>
            <input type="number" min={0} max={100} value={form.weights[key]} onChange={(e) => setForm({ ...form, weights: { ...form.weights, [key]: Number(e.target.value) } })} />
          </label>
        ))}
        <p className={total === 100 ? "muted" : "block"}>Total {total}{total !== 100 && ". It must be 100."}</p>
      </fieldset>
      <fieldset>
        <legend>Limits</legend>
        <Field label="Emails on one day"><input {...number("emailsPerDay")} /></Field>
        <Field label="People at one company at a time"><input {...number("peoplePerCompany")} /></Field>
        <Field label="Days before you write to a person again"><input {...number("quietDays")} /></Field>
        <Field label="Claude cost for one month, in dollars"><input {...number("monthlyLimitUsd")} /></Field>
        <label className="check"><input type="checkbox" checked={form.watchDaily} onChange={(e) => setForm({ ...form, watchDaily: e.target.checked })} />Check for news once a day</label>
        <small>This sends the names of your companies to GDELT, a public news index.</small>
      </fieldset>
      <button className="primary" disabled={busy !== null || total !== 100}>Save settings</button>
    </form>
  );
}

const BLANK: Omit<T.Offering, "id"> = { name: "", problem: "", personaIds: [], signs: [], keywords: [], proof: [], useful: "", question: "", size: "", poorFit: [] };

function Offerings() {
  const { reference } = useReference();
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <section>
      <div className="row between"><h2>Offerings</h2><button type="button" onClick={() => setOpenId("new")}>Add offering</button></div>
      {openId === "new" && <OfferingForm initial={BLANK} onDone={() => setOpenId(null)} />}
      {reference.offerings.map((o) =>
        openId === o.id ? <OfferingForm key={o.id} id={o.id} initial={o} onDone={() => setOpenId(null)} /> : (
          <article key={o.id} className="offering">
            <div><h3>{o.name}</h3><p>{o.problem}</p></div>
            <button type="button" className="quiet" onClick={() => setOpenId(o.id)}>Edit</button>
          </article>
        ),
      )}
    </section>
  );
}

type ListKey = "signs" | "keywords" | "proof" | "poorFit";

function OfferingForm({ id, initial, onDone }: { id?: string; initial: Omit<T.Offering, "id">; onDone: () => void }) {
  const { reference, reloadReference } = useReference();
  const { busy, run } = useAction();
  const [form, setForm] = useState(initial);
  const [lists, setLists] = useState<Record<ListKey, string>>({ signs: initial.signs.join("\n"), keywords: initial.keywords.join("\n"), proof: initial.proof.join("\n"), poorFit: initial.poorFit.join("\n") });
  const text = (key: "name" | "problem" | "useful" | "question" | "size") => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  const lines = (key: ListKey) => ({ rows: 3, value: lists[key], onChange: (e: { target: { value: string } }) => setLists({ ...lists, [key]: e.target.value }) });
  const save = () =>
    run("save", async () => {
      const split = (value: string) => value.split("\n").map((v) => v.trim()).filter(Boolean);
      const { name, problem, personaIds, useful, question, size } = form;
      const body = { name, problem, personaIds, useful, question, size, signs: split(lists.signs), keywords: split(lists.keywords), proof: split(lists.proof), poorFit: split(lists.poorFit) };
      await (id ? call("PATCH", `/offerings/${id}`, body) : call("POST", "/offerings", body));
      await reloadReference();
      onDone();
      return "Offering saved.";
    });
  return (
    <form className="panel form" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Field label="Name"><input required {...text("name")} /></Field>
      <Field label="Problem it solves"><textarea required rows={2} {...text("problem")} /></Field>
      <fieldset className="roles"><legend>Roles that have this problem</legend>
        {reference.personas.map((p) => (
          <label key={p.id} className="check"><input type="checkbox" checked={form.personaIds.includes(p.id)} onChange={(e) => setForm({ ...form, personaIds: e.target.checked ? [...form.personaIds, p.id] : form.personaIds.filter((x) => x !== p.id) })} />{p.name}</label>
        ))}
      </fieldset>
      <Field label="Proof" hint="One on each line. A draft can use only these results."><textarea {...lines("proof")} /></Field>
      <div className="pair">
        <Field label="Signs of need" hint="One on each line"><textarea {...lines("signs")} /></Field>
        <Field label="When it is a poor fit" hint="One on each line"><textarea {...lines("poorFit")} /></Field>
      </div>
      <Field label="Keywords" hint="One on each line. Used only when Claude is off."><textarea {...lines("keywords")} /></Field>
      <Field label="Something useful you can send" hint='Completes the sentence "I can send you ..."'><input {...text("useful")} /></Field>
      <Field label="Opening question"><input {...text("question")} /></Field>
      <Field label="Typical size"><input {...text("size")} /></Field>
      <div className="row"><button className="primary" disabled={busy !== null}>Save offering</button><button type="button" onClick={onDone}>Cancel</button></div>
    </form>
  );
}
