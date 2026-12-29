import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { STARTERS } from "../../shared/touches.ts";
import type * as T from "../../shared/types.ts";
import { type CampaignRow, call, useData } from "../api.ts";
import { Dialog, Empty, Field, Loading, OfferingOptions, Page, plural, shortDay, useAction, useIndustryPath, useReference, useWords } from "../ui.tsx";

export function Campaigns() {
  const { data, error } = useData<CampaignRow[]>(useIndustryPath("/campaigns"));
  const { reference } = useReference();
  const { busy, run } = useAction();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const words = useWords();
  const offerings = reference.offerings.filter((o) => !o.archived);
  // The select shows the groups first, so its first option is not always the first record.
  const first = [...reference.practices.map((p) => p.id), null].flatMap((id) => offerings.filter((o) => o.practiceId === id))[0];
  const [form, setForm] = useState({ name: "", offeringId: first?.id ?? "", starter: STARTERS[0]!.id });
  if (!data) return <Loading error={error} />;
  return (
    <Page title="Campaigns" lead={`A campaign takes one ${words.item} to a group of people, with a series of touches that you plan.`} actions={<button type="button" className="primary" onClick={() => setOpen(true)}>New campaign</button>}>
      {data.length === 0 && <Empty>No campaigns yet.</Empty>}
      {data.length > 0 && (
        <div className="scroll">
          <table>
            <thead><tr><th>Campaign</th><th>Touches</th><th>People</th><th>Batches</th><th>Next start</th><th>Drafts</th><th>Approved</th><th>Sent</th></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td><Link to={`/campaigns/${c.id}`}>{c.name}</Link><small>{c.offering}</small></td>
                  <td className="number">{c.touchCount}</td><td className="number">{c.people}</td><td className="number">{c.batches}</td><td>{c.nextStart ? shortDay(c.nextStart) : <span className="muted">None</span>}</td><td className="number">{c.drafts}</td><td className="number">{c.approved}</td><td className="number">{c.sent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <Dialog title="New campaign" onClose={() => setOpen(false)}>
          <form onSubmit={(e) => { e.preventDefault(); run("new", async () => { const c = await call<T.Campaign>("POST", "/campaigns", form); navigate(`/campaigns/${c.id}`); }); }}>
            <Field label="Name"><input required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label={words.Item}>
              <select required value={form.offeringId} onChange={(e) => setForm({ ...form, offeringId: e.target.value })}>
                <OfferingOptions offerings={offerings} />
              </select>
            </Field>
            <fieldset className="choices">
              <legend>Start with these touches. You can change all of them later.</legend>
              {STARTERS.map((s) => (
                <label key={s.id} className="check"><input type="radio" name="starter" checked={form.starter === s.id} onChange={() => setForm({ ...form, starter: s.id })} />
                  <span>{s.name}<small>{s.steps.length ? `${plural(s.steps.length, "touch", "touches")} in ${s.steps.at(-1)!.day} weekdays` : "Add each touch yourself"}</small></span>
                </label>
              ))}
            </fieldset>
            <button className="primary" disabled={busy !== null}>Create campaign</button>
          </form>
        </Dialog>
      )}
    </Page>
  );
}
