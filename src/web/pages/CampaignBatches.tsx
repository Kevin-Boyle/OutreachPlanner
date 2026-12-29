import { Fragment } from "react";
import { Link } from "react-router";
import { isUnwritten, nameOf } from "../../shared/touches.ts";
import type * as T from "../../shared/types.ts";
import { type BatchView, type CampaignView, type MessageView, type SequenceView, call } from "../api.ts";
import { Empty, dayName, plural, shortDay, useAction, useReference } from "../ui.tsx";

const isOpen = (s: SequenceView) => s.status === "active" || s.status === "paused";

export function Batches({ data, reload }: { data: CampaignView; reload: () => Promise<void> }) {
  const { batches } = data;
  if (batches.length === 0) return <Empty>Nobody is in this campaign yet. Add people, and choose how many start together and when.</Empty>;
  const of = (b: BatchView) => data.sequences.filter((s) => s.batchId === b.id);
  const open = batches.filter((b) => of(b).some(isOpen));
  const done = batches.filter((b) => !open.includes(b)).reverse();
  return (
    <div className="stack">
      {open.length > 0 && <Legend />}
      {open.map((b) => <Batch key={b.id} batch={b} sequences={of(b)} data={data} reload={reload} />)}
      {done.length > 0 && (
        <section>
          <h2>Finished batches</h2>
          {done.map((b) => (
            <details key={b.id} className="finished">
              <summary><b>{b.name}</b> started {shortDay(b.startsOn)}, {plural(b.people, "person", "people")}</summary>
              <Grid sequences={of(b)} data={data} reload={reload} />
            </details>
          ))}
        </section>
      )}
    </div>
  );
}

const Legend = () => (
  <ul className="legend">
    {[["planned", "Planned, no text"], ["draft", "Draft to review"], ["approved", "Ready to send"], ["sent", "Done"]].map(([k, label]) => <li key={k}><i className={`cell ${k}`} />{label}</li>)}
  </ul>
);

function Batch({ batch: b, sequences, data, reload }: { batch: BatchView; sequences: SequenceView[]; data: CampaignView; reload: () => Promise<void> }) {
  const { reference } = useReference();
  const { busy, run } = useAction();
  const act = (action: "pause" | "resume" | "stop" | "remove") => run(action, async () => { await call("POST", `/batches/${b.id}`, { action }); await reload(); });
  const edit = (patch: { name?: string; startsOn?: string }) => run("edit", async () => { try { await call("PATCH", `/batches/${b.id}`, patch); } finally { await reload(); } return patch.startsOn && `${b.name} moved. The days between touches stay the same.`; });
  const isPaused = sequences.some((s) => s.status === "paused");
  const isRunning = sequences.some((s) => s.status === "active");
  const parts = [plural(b.people, "person", "people"), b.toWrite > 0 && `${b.toWrite} without text`, b.toReview > 0 && `${b.toReview} to review`, b.nextOn && `next touch ${dayName(b.nextOn < reference.today ? reference.today : b.nextOn)}`].filter(Boolean);
  return (
    <section className="batch">
      <header className="row between">
        <div>
          <h2><input className="name" aria-label="Name of the batch" key={b.name} defaultValue={b.name} size={Math.max(8, b.name.length)} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== b.name && edit({ name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></h2>
          <small>{parts.join(", ")}</small>
        </div>
        <div className="row">
          {b.hasStarted ? <small>Started {dayName(b.startsOn)}</small> : (
            <label className="starts"><small>Starts</small><input type="date" min={reference.today} key={b.startsOn} defaultValue={b.startsOn} disabled={busy !== null} onChange={(e) => e.target.value && e.target.value !== b.startsOn && edit({ startsOn: e.target.value })} /></label>
          )}
          {isPaused && <button type="button" className="primary" disabled={busy !== null} onClick={() => act("resume")}>Continue</button>}
          {isRunning && <button type="button" className="quiet" disabled={busy !== null} onClick={() => act("pause")}>Pause</button>}
          {b.hasStarted
            ? <button type="button" className="quiet danger" disabled={busy !== null} onClick={() => confirm(`Stop ${b.name}? The touches that are left are cancelled for everybody in it.`) && act("stop")}>Stop</button>
            : <button type="button" className="quiet danger" disabled={busy !== null} onClick={() => confirm(`Remove ${b.name}? Its planned touches and drafts are deleted. The people stay in your list.`) && act("remove")}>Remove</button>}
        </div>
      </header>
      <Grid sequences={sequences} data={data} reload={reload} canMove />
    </section>
  );
}

/** One row for each person and one column for each touch. */
function Grid({ sequences, data, reload, canMove = false }: { sequences: SequenceView[]; data: CampaignView; reload: () => Promise<void>; canMove?: boolean }) {
  const { campaign, batches } = data;
  const { busy, run } = useAction();
  // A removed touch stays in the table if somebody here received it.
  const touches = campaign.touches.filter((t) => !t.removed || sequences.some((s) => s.messages.some((m) => m.touchId === t.id)));
  const others = canMove ? batches.filter((b) => b.id !== sequences[0]?.batchId && sequences.length > 0 && data.sequences.some((s) => s.batchId === b.id && isOpen(s))) : [];
  const move = (s: SequenceView, batchId: string) => run(s.id, async () => { await call("POST", `/sequences/${s.id}/move`, { batchId }); await reload(); return `${s.contact.name} moved.`; });
  return (
    <div className="scroll">
      <table className="grid">
        <thead>
          <tr><th>Person</th>{touches.map((t) => <th key={t.id}>{nameOf(t)}<small>{t.removed ? "removed" : t.day === 0 ? "start day" : `day +${t.day}`}</small></th>)}{others.length > 0 && <th><span className="hidden">Move</span></th>}</tr>
        </thead>
        <tbody>
          {sequences.map((s) => (
            <tr key={s.id}>
              <td><Link to={`/campaigns/${campaign.id}?s=${s.id}`}>{s.contact.name}</Link><small>{s.contact.title}, {s.company}</small>{(s.status === "paused" || s.status === "stopped") && <small className="hold">{s.statusReason}</small>}</td>
              {touches.map((t) => <Fragment key={t.id}><Cell touch={t} message={s.messages.find((m) => m.touchId === t.id)} campaignId={campaign.id} isPaused={s.status === "paused"} /></Fragment>)}
              {others.length > 0 && (
                <td>
                  {isOpen(s) && !s.messages.some((m) => m.status === "sent" || m.status === "sending") && (
                    <select aria-label={`Move ${s.contact.name} to another batch`} value="" disabled={busy !== null} onChange={(e) => move(s, e.target.value)}>
                      <option value="" disabled>Move to</option>
                      {others.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cell({ touch, message: m, campaignId, isPaused }: { touch: T.Touch; message: MessageView | undefined; campaignId: string; isPaused: boolean }) {
  if (!m) return <td><span className="muted">None</span></td>;
  const state = isUnwritten(m) ? "planned" : m.status;
  const label = { planned: "Planned", draft: "Draft", approved: touch.channel === "other" ? "To do" : "Ready", sending: "Not certain", sent: "Done", cancelled: "Cancelled" }[state];
  return (
    <td>
      <Link className={`cell ${state} ${isPaused ? "paused" : ""}`} to={`/campaigns/${campaignId}?m=${m.id}`} title={m.fixedDate ? "You set this date by hand" : undefined}>
        <span>{shortDay(m.sentOn ?? m.scheduledOn)}</span><small>{isPaused && m.status !== "sent" ? "Paused" : label}</small>
      </Link>
    </td>
  );
}
