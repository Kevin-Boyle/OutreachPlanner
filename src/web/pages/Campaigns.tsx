import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type * as T from "../../shared/types.ts";
import { type CampaignRow, call, useData } from "../api.ts";
import { Dialog, Empty, Field, Loading, OfferingOptions, Page, useAction, useIndustryPath, useReference, useWords } from "../ui.tsx";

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
  const [form, setForm] = useState({ name: "", offeringId: first?.id ?? "" });
  if (!data) return <Loading error={error} />;
  return (
    <Page title="Campaigns" lead={`A campaign is one ${words.item} and the people who have an accepted match for it.`} actions={<button type="button" className="primary" onClick={() => setOpen(true)}>New campaign</button>}>
      {data.length === 0 && <Empty>No campaigns yet.</Empty>}
      {data.length > 0 && (
        <div className="scroll">
          <table>
            <thead><tr><th>Campaign</th><th>People</th><th>Drafts</th><th>Approved</th><th>Sent</th></tr></thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id}>
                  <td><Link to={`/campaigns/${c.id}`}>{c.name}</Link><small>{c.offering}</small></td>
                  <td className="number">{c.people}</td><td className="number">{c.drafts}</td><td className="number">{c.approved}</td><td className="number">{c.sent}</td>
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
            <button className="primary" disabled={busy !== null}>Create campaign</button>
          </form>
        </Dialog>
      )}
    </Page>
  );
}
