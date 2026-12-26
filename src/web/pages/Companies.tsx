import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type * as T from "../../shared/types.ts";
import { type Account, call, useData } from "../api.ts";
import { Dialog, Field, Loading, Page, plural, useAction, useReference } from "../ui.tsx";

export function Companies() {
  const { data, error } = useData<Account[]>("/companies");
  const [adding, setAdding] = useState(false);
  if (!data) return <Loading error={error} />;
  return (
    <Page
      title="Companies"
      lead="Add a company, save what it has published, then see which offerings fit which roles."
      actions={<button type="button" className="primary" onClick={() => setAdding(true)}>Add company</button>}
    >
      <div className="scroll">
        <table>
          <thead><tr><th>Company</th><th>Current events</th><th>Accepted matches</th><th>To review</th><th>People</th></tr></thead>
          <tbody>
            {data.map((a) => (
              <tr key={a.id}>
                <td><Link to={`/companies/${a.id}`}>{a.name}</Link>{a.isSample && <span className="tag">Sample</span>}<small>{a.about || plural(a.sources, "source")}</small></td>
                <td className="number">{a.signals || <Dash />}</td>
                <td className="number">{a.accepted || <Dash />}</td>
                <td className="number">{a.toReview ? <b>{a.toReview}</b> : <Dash />}</td>
                <td className="number">{a.people || <Dash />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && <AddCompany onClose={() => setAdding(false)} />}
    </Page>
  );
}

const Dash = () => <span className="muted">0</span>;

function AddCompany({ onClose }: { onClose: () => void }) {
  const { reference } = useReference();
  const { busy, run } = useAction();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", about: "", industryId: reference.industries[0]?.id ?? "" });
  return (
    <Dialog title="Add company" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run("add", async () => {
            const company = await call<T.Company>("POST", "/companies", form);
            navigate(`/companies/${company.id}?tab=sources`);
          });
        }}
      >
        <Field label="Name"><input required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Short description" hint="Optional"><input value={form.about} onChange={(e) => setForm({ ...form, about: e.target.value })} /></Field>
        <Field label="Industry">
          <select value={form.industryId} onChange={(e) => setForm({ ...form, industryId: e.target.value })}>
            {reference.industries.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </Field>
        <button className="primary" disabled={busy !== null}>Add company</button>
      </form>
    </Dialog>
  );
}
