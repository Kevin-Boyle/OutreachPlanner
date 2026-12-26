import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { isFor, leaves, personasOf, within } from "../../shared/catalog.ts";
import type * as T from "../../shared/types.ts";
import { type Library, type Reference, call, useData } from "../api.ts";
import { Dialog, Empty, Field, Loading, OfferingOptions, Page, Results, plural, useAction, useReference, useWords } from "../ui.tsx";

const VIEWS = ["list", "industries", "partners"] as const;
const NONE = "none";

export function Offerings() {
  const { reference, industryId } = useReference();
  const words = useWords();
  const [params, setParams] = useSearchParams();
  const { data: library, error } = useData<Library>("/library");
  const [dialog, setDialog] = useState<"group" | "partner" | null>(null);
  if (!library) return <Loading error={error} />;
  const view = VIEWS.find((v) => v === params.get("view")) ?? "list";
  const active = reference.offerings.filter((o) => !o.archived);
  const add = `/offerings/new${params.get("group") && params.get("group") !== NONE ? `?group=${params.get("group")}` : ""}`;
  return (
    <Page
      title={words.Items}
      lead={industryName(reference, industryId) ?? `What you sell, in ${words.groups}, and who each one is for.`}
      actions={view === "partners" ? <button type="button" className="primary" onClick={() => setDialog("partner")}>Add partner</button> : (
        <><button type="button" onClick={() => setDialog("group")}>Add {words.group}</button><Link className="button primary" to={add}>Add {words.item}</Link></>
      )}
    >
      <div className="tabs" role="tablist">
        {VIEWS.map((v) => (
          <button key={v} type="button" role="tab" aria-selected={v === view} onClick={() => setParams(v === "list" ? {} : { view: v }, { replace: true })}>
            {{ list: words.Groups, industries: "Industry coverage", partners: "Partners" }[v]}
            <span className="count">{{ list: reference.practices.length, industries: "", partners: reference.partners.length }[v]}</span>
          </button>
        ))}
      </div>
      {view === "list" ? <Groups library={library} /> : view === "industries" ? <Coverage offerings={active} /> : <Partners />}
      {dialog === "group" && <NameDialog title={`Add ${words.group}`} path="/practices" onClose={() => setDialog(null)} />}
      {dialog === "partner" && <NameDialog title="Add partner" path="/partners" hasContact onClose={() => setDialog(null)} />}
    </Page>
  );
}

const industryName = (reference: Reference, id: string) => {
  const name = reference.industries.find((i) => i.id === id)?.name;
  return name && `Only what is for ${name.toLowerCase()}. Choose "All industries" in the menu to see everything.`;
};

/** True if the offering is for at least one industry in the menu selection. */
export function useIsShown() {
  const { reference, industryId } = useReference();
  const scope = within(reference.industries, industryId);
  return (o: T.Offering) => !industryId || [...scope].some((id) => isFor(o, reference.industries, id));
}

function Groups({ library }: { library: Library }) {
  const { reference, reloadReference } = useReference();
  const words = useWords();
  const { busy, run } = useAction();
  const isShown = useIsShown();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const groups: { id: string; practice: T.Practice | null; name: string }[] = [
    ...reference.practices.map((practice) => ({ id: practice.id, practice, name: practice.name })),
    { id: NONE, practice: null, name: `No ${words.group} yet` },
  ];
  const find = query.trim().toLowerCase();
  const shown = reference.offerings.filter((o) => isShown(o) && (showArchived || !o.archived) && (!find || `${o.name} ${o.problem} ${o.signs.join(" ")}`.toLowerCase().includes(find)));
  const rowsOf = (group: string) => shown.filter((o) => (o.practiceId ?? NONE) === group);
  const current = groups.some((g) => g.id === params.get("group")) ? params.get("group") : null;
  const visible = groups.filter((g) => (current ? g.id === current : g.practice ? !find || rowsOf(g.id).length > 0 : rowsOf(g.id).length > 0));
  const hasIndex = groups.filter((g) => g.practice || rowsOf(g.id).length > 0).length > 1;
  const move = () =>
    run("move", async () => {
      await call("POST", "/offerings/move", { offeringIds: chosen, practiceId: target === NONE ? null : target });
      await reloadReference();
      setChosen([]);
      return "Moved.";
    });
  return (
    <div className={hasIndex ? "library" : ""}>
      {/* With one group, a list of groups has no use. */}
      {hasIndex && (
        <nav className="index" aria-label={words.Groups}>
          <button type="button" aria-current={!current} onClick={() => setParams({}, { replace: true })}>All<span className="count">{shown.length}</span></button>
          {groups.filter((g) => g.practice || rowsOf(g.id).length > 0).map((g) => (
            <button key={g.id} type="button" aria-current={g.id === current} onClick={() => setParams({ group: g.id }, { replace: true })}>{g.name}<span className="count">{rowsOf(g.id).length}</span></button>
          ))}
        </nav>
      )}
      <div className="stack">
        <div className="row">
          <input className="search" type="search" aria-label="Search" placeholder={`Search ${words.items}`} value={query} onChange={(e) => setQuery(e.target.value)} />
          {reference.offerings.some((o) => o.archived) && <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Show archived</label>}
          {chosen.length > 0 && (
            <form className="row" onSubmit={(e) => { e.preventDefault(); move(); }}>
              <label>Move {chosen.length} to <select required value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
              <button className="primary" disabled={busy !== null}>Move</button>
            </form>
          )}
        </div>
        {shown.length === 0 && <Empty>Nothing here yet.</Empty>}
        {visible.map((g) => <Group key={g.id} name={g.name} practice={g.practice} rows={rowsOf(g.id)} library={library} chosen={chosen} onChoose={setChosen} />)}
      </div>
    </div>
  );
}

function Group({ name, practice, rows, library, chosen, onChoose }: { name: string; practice: T.Practice | null; rows: T.Offering[]; library: Library; chosen: string[]; onChoose: (ids: string[]) => void }) {
  const { reference } = useReference();
  const words = useWords();
  const [editing, setEditing] = useState(false);
  return (
    <section>
      <div className="row between"><h2>{name}</h2>{practice && <button type="button" className="quiet" onClick={() => setEditing(true)}>Edit</button>}</div>
      <p className="muted">{practice?.summary ?? `Select the boxes to move these to a ${words.group}.`}</p>
      {rows.length === 0 ? <Empty>No {words.items} here.</Empty> : (
        <ul className="offerings">
          {rows.map((o) => {
            const personas = personasOf(o, reference.personas, reference.industries);
            const partners = reference.joints.filter((j) => j.offeringId === o.id).map((j) => reference.partners.find((p) => p.id === j.partnerId)!.name);
            return (
              <li key={o.id} className={o.archived ? "archived" : ""}>
                <input type="checkbox" aria-label={`Select ${o.name}`} checked={chosen.includes(o.id)} onChange={(e) => onChoose(e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))} />
                <div>
                  <h3><Link to={`/offerings/${o.id}`}>{o.name}</Link>{o.archived && <span className="tag">Archived</span>}</h3>
                  <p>{o.problem}</p>
                  <small>{scopeText(o, reference)}. {personas.length ? plural(personas.length, "persona") : <span className="hold">No persona yet</span>}{partners.length > 0 && `. With ${partners.join(", ")}`}</small>
                </div>
                <small><Results tally={library.byOffering[o.id]} /></small>
              </li>
            );
          })}
        </ul>
      )}
      {editing && practice && <NameDialog title={`Edit ${words.group}`} path="/practices" record={practice} onClose={() => setEditing(false)} />}
    </section>
  );
}

export const scopeText = (o: T.Offering, reference: Reference) =>
  o.industryIds.length === 0 ? "Every industry" : o.industryIds.map((id) => reference.industries.find((i) => i.id === id)?.name).filter(Boolean).join(", ");

/** One row for each offering and one column for each industry. An empty column or row shows what is missing. */
function Coverage({ offerings }: { offerings: T.Offering[] }) {
  const { reference, industryId } = useReference();
  const words = useWords();
  const isShown = useIsShown();
  const scope = industryId ? within(reference.industries, industryId) : null;
  const industries = leaves(reference.industries).filter((i) => !scope || scope.has(i.id));
  const groups = [...reference.practices.map((p) => ({ id: p.id as string | null, name: p.name })), { id: null, name: `No ${words.group} yet` }];
  const personasIn = (o: T.Offering, id: string) => personasOf(o, reference.personas, reference.industries).filter((p) => p.industryId === id);
  return (
    <>
      <p className="muted">Each number is how many personas in that industry the {words.item} is for. An empty cell means that it is not for that industry.</p>
      <div className="scroll">
        <table className="coverage">
          <thead><tr><th>{words.Item}</th>{industries.map((i) => <th key={i.id}><Link to={`/industries/${i.id}`}>{i.name}</Link></th>)}</tr></thead>
          {groups.map((g) => {
            const rows = offerings.filter((o) => o.practiceId === g.id && isShown(o));
            return rows.length > 0 && (
              <tbody key={g.id}>
                <tr><th colSpan={industries.length + 1}>{g.name}</th></tr>
                {rows.map((o) => (
                  <tr key={o.id}>
                    <td><Link to={`/offerings/${o.id}`}>{o.name}</Link></td>
                    {industries.map((i) => {
                      const found = personasIn(o, i.id);
                      return <td key={i.id} title={found.map((p) => p.name).join(", ")}>{found.length > 0 && <b>{found.length}</b>}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            );
          })}
          <tfoot>
            <tr><th>Personas with nothing for them</th>{industries.map((i) => {
              const open = reference.personas.filter((p) => p.industryId === i.id && !p.archived && !offerings.some((o) => personasIn(o, i.id).includes(p)));
              return <td key={i.id}>{open.length === 0 ? <span className="muted">None</span> : open.map((p) => <Link key={p.id} to={`/personas/${p.id}`}>{p.name}</Link>)}</td>;
            })}</tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

const STAGES: Record<T.JointStage, string> = { selling: "Selling together", agreed: "Agreed, not sold yet", idea: "An idea" };

function Partners() {
  const { reference } = useReference();
  const words = useWords();
  const [joining, setJoining] = useState<{ partner: T.Partner; joint?: T.Joint } | null>(null);
  const [editing, setEditing] = useState<T.Partner | null>(null);
  const isShown = useIsShown();
  return (
    <>
      <p className="muted">Companies that sell with you, and what you offer together. A match shows the partner, and says if the company's own documents name them.</p>
      {reference.partners.length === 0 && <Empty>No partners yet. Add a software maker or a cloud provider that you sell with.</Empty>}
      <div className="stack partners">
        {reference.partners.map((partner) => {
          const joints = reference.joints.filter((j) => j.partnerId === partner.id).map((joint) => ({ joint, offering: reference.offerings.find((o) => o.id === joint.offeringId)! })).filter((j) => isShown(j.offering));
          return (
            <section key={partner.id}>
              <div className="row between"><h2>{partner.name}</h2><span className="row"><button type="button" className="quiet" onClick={() => setEditing(partner)}>Edit</button><button type="button" onClick={() => setJoining({ partner })}>Add joint {words.item}</button></span></div>
              <p>{partner.summary}</p>
              {partner.contact && <p className="muted">{partner.contact}</p>}
              {joints.length === 0 ? <Empty>No joint {words.items}{reference.joints.some((j) => j.partnerId === partner.id) && " for this industry"} yet.</Empty> : (
                <div className="scroll"><table>
                  <thead><tr><th>{words.Item}</th><th>What you do</th><th>What they do</th><th>Status</th><th><span className="hidden">Change</span></th></tr></thead>
                  <tbody>{(Object.keys(STAGES) as T.JointStage[]).flatMap((stage) => joints.filter((j) => j.joint.stage === stage)).map(({ joint, offering }) => (
                    <tr key={joint.id}>
                      <td><Link to={`/offerings/${offering.id}`}>{offering.name}</Link><small>{scopeText(offering, reference)}</small></td>
                      <td>{joint.ours}</td><td>{joint.theirs}</td><td>{STAGES[joint.stage]}</td>
                      <td><button type="button" className="quiet" onClick={() => setJoining({ partner, joint })}>Edit</button></td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </section>
          );
        })}
      </div>
      {joining && <JointDialog {...joining} onClose={() => setJoining(null)} />}
      {editing && <NameDialog title="Edit partner" path="/partners" record={editing} hasContact onClose={() => setEditing(null)} />}
    </>
  );
}

export function JointDialog({ partner, offering, joint, onClose }: { partner?: T.Partner; offering?: T.Offering; joint?: T.Joint; onClose: () => void }) {
  const { reference, reloadReference } = useReference();
  const words = useWords();
  const { busy, run } = useAction();
  const [form, setForm] = useState<Omit<T.Joint, "id">>(joint ?? { partnerId: partner?.id ?? "", offeringId: offering?.id ?? "", stage: "idea", ours: "", theirs: "" });
  const isTaken = (partnerId: string, offeringId: string) => reference.joints.some((j) => j.partnerId === partnerId && j.offeringId === offeringId);
  const save = () => run("save", async () => {
    const { stage, ours, theirs } = form;
    await (joint ? call("PATCH", `/joints/${joint.id}`, { stage, ours, theirs }) : call("POST", "/joints", form));
    await reloadReference();
    onClose();
    return "Saved.";
  });
  return (
    <Dialog title={joint ? `Edit joint ${words.item}` : `Add joint ${words.item}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        {!partner && !joint && <Field label="Partner"><select required value={form.partnerId} onChange={(e) => setForm({ ...form, partnerId: e.target.value })}><option value="">Choose</option>{reference.partners.filter((p) => !isTaken(p.id, form.offeringId)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
        {!offering && !joint && <Field label={words.Item}><select required value={form.offeringId} onChange={(e) => setForm({ ...form, offeringId: e.target.value })}><option value="">Choose</option><OfferingOptions offerings={reference.offerings.filter((o) => !o.archived && !isTaken(form.partnerId, o.id))} /></select></Field>}
        <Field label="What you do"><textarea rows={2} value={form.ours} onChange={(e) => setForm({ ...form, ours: e.target.value })} /></Field>
        <Field label="What they do"><textarea rows={2} value={form.theirs} onChange={(e) => setForm({ ...form, theirs: e.target.value })} /></Field>
        <Field label="Status"><select value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value as T.JointStage })}>{Object.entries(STAGES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <div className="row">
          <button className="primary" disabled={busy !== null}>Save</button>
          {joint && <button type="button" className="danger" disabled={busy !== null} onClick={() => run("remove", async () => { await call("DELETE", `/joints/${joint.id}`); await reloadReference(); onClose(); return "Removed."; })}>Remove</button>}
        </div>
      </form>
    </Dialog>
  );
}

/** Adds or changes a practice area or a partner. */
function NameDialog({ title, path, record, hasContact = false, onClose }: { title: string; path: string; record?: { id: string; name: string; summary: string; contact?: string }; hasContact?: boolean; onClose: () => void }) {
  const { reloadReference } = useReference();
  const { busy, run } = useAction();
  const [form, setForm] = useState({ name: record?.name ?? "", summary: record?.summary ?? "", ...(hasContact ? { contact: record?.contact ?? "" } : {}) });
  const finish = (work: () => Promise<unknown>, done: string) => run("save", async () => { await work(); await reloadReference(); onClose(); return done; });
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); finish(() => (record ? call("PATCH", `${path}/${record.id}`, form) : call("POST", path, form)), "Saved."); }}>
        <Field label="Name"><input required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Short description"><textarea rows={2} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></Field>
        {hasContact && <Field label="Who to speak with, and how"><textarea rows={2} value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} /></Field>}
        <div className="row">
          <button className="primary" disabled={busy !== null}>Save</button>
          {record && <button type="button" className="danger" disabled={busy !== null} onClick={() => confirm(`Remove ${record.name}?`) && finish(() => call("DELETE", `${path}/${record.id}`), "Removed.")}>Remove</button>}
        </div>
      </form>
    </Dialog>
  );
}
