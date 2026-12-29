import { useState } from "react";
import type * as T from "../../shared/types.ts";
import { call } from "../api.ts";
import { Field, Page, useAction, useReference } from "../ui.tsx";

const WEIGHTS: [keyof T.Weights, string][] = [["fit", "Offering fit"], ["reason", "Reason to write now"], ["influence", "Influence"], ["relationship", "Relationship"], ["reachability", "Reachability"]];

export function Setup() {
  const { reference } = useReference();
  return (
    <Page title="Setup" lead="Who you are, how you write, and the limits the planner must respect.">
      <p className="connection">
        {reference.mailAddress ? <><b>Mail is connected</b> as {reference.mailAddress}. An email leaves only when you select "Send now".</> : <><b>Mail is not connected.</b> In a terminal, stop the planner, run <code>npm run connect mail</code>, then start it again.</>}
      </p>
      <p className="connection">
        {reference.engine === "claude" ? <><b>Claude is connected.</b> It uses {reference.model}.</> : <><b>Claude is not connected.</b> To save a key, run <code>npm run connect claude</code>.</>}
        {" "}Passwords and keys stay in this computer's credential store. This page never asks for them.
      </p>
      <SettingsForm initial={reference.settings} />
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
        <Field label="What you sell" hint="Changes the words in the app. Your records stay the same.">
          <select value={form.sells} onChange={(e) => setForm({ ...form, sells: e.target.value as T.Settings["sells"] })}>
            <option value="services">Services: practice areas and offerings</option>
            <option value="products">Products: product lines and products</option>
          </select>
        </Field>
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
