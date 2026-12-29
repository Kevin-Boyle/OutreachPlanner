import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { isUnwritten, nameOf } from "../../shared/touches.ts";
import type * as T from "../../shared/types.ts";
import { type CampaignView, type MessageView, type SequenceView, call } from "../api.ts";
import { Empty, OUTCOME, Quote, dayName, fullDay, plural, shortDay, useAction, useNotice, useReference } from "../ui.tsx";

const toReview = (s: SequenceView) => (s.status === "active" ? s.messages.filter((m) => m.status === "draft" && !isUnwritten(m)).length : 0);

export function Messages({ data, reload, write, isWriting }: { data: CampaignView; reload: () => Promise<void>; write: (sequenceId: string) => void; isWriting: boolean }) {
  const { campaign, sequences, posts, batches } = data;
  const [params, setParams] = useSearchParams();
  const { reloadReference } = useReference();
  const { busy, run } = useAction();
  const wantedMessage = params.get("m");
  const wantedSequence = params.get("s");
  const inPosts = wantedSequence === "posts" || posts.some((p) => p.id === wantedMessage);
  const ordered = batches.flatMap((b) => sequences.filter((s) => s.batchId === b.id));
  const waiting = ordered.filter((s) => toReview(s) > 0);
  const selected = ordered.find((s) => s.id === wantedSequence || s.messages.some((m) => m.id === wantedMessage)) ?? waiting[0] ?? ordered[0];
  const select = (s: string) => { setParams({ tab: "messages", s }, { replace: true }); scrollTo({ top: 0 }); };
  const next = waiting.find((s) => s.id !== selected?.id && ordered.indexOf(s) > ordered.indexOf(selected!)) ?? waiting.find((s) => s.id !== selected?.id);
  const addPost = () =>
    run("post", async () => {
      await call("POST", `/campaigns/${campaign.id}/post`);
      await Promise.all([reload(), reloadReference()]);
      select("posts");
    });
  return (
    <div className="campaign">
      <nav aria-label="People in this campaign" className="roster">
        {batches.filter((b) => b.people > 0).map((b) => {
          const people = ordered.filter((s) => s.batchId === b.id);
          return (
            <details key={b.id} open={people.some((s) => s.status === "active" || s.status === "paused" || s.id === selected?.id)}>
              <summary>{b.name}<small>{b.hasStarted ? "Started" : "Starts"} {shortDay(b.startsOn)}</small></summary>
              <ul>
                {people.map((s) => (
                  <li key={s.id}>
                    <button type="button" aria-current={!inPosts && s.id === selected?.id} onClick={() => select(s.id)}>
                      <b>{s.contact.name}</b><small>{s.company}</small><small>{progress(s)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
        {posts.length > 0 && <ul><li><button type="button" aria-current={inPosts} onClick={() => select("posts")}><b>LinkedIn posts</b><small>{plural(posts.length, "post")}</small></button></li></ul>}
        <button type="button" className="quiet" disabled={busy !== null} onClick={addPost}>{busy === "post" ? "Writing a post" : "Draft a LinkedIn post"}</button>
      </nav>
      <div className="stack">
        {inPosts ? posts.map((m) => <Message key={m.id} message={m} reload={reload} isTarget={m.id === wantedMessage} />)
          : selected ? <Sequence key={selected.id} sequence={selected} reload={reload} target={wantedMessage} write={() => write(selected.id)} isWriting={isWriting} />
          : <Empty>There are no messages yet. Add people to get the first drafts.</Empty>}
        {!inPosts && next && <div><button type="button" onClick={() => select(next.id)}>Next to review: {next.contact.name}</button></div>}
      </div>
    </div>
  );
}

function progress(s: SequenceView): string {
  if (s.status !== "active") return s.status === "paused" ? "Paused" : s.statusReason || s.status;
  const n = (status: T.MessageStatus) => s.messages.filter((m) => m.status === status).length;
  const unwritten = s.messages.filter(isUnwritten).length;
  return [unwritten && `${unwritten} without text`, toReview(s) && `${toReview(s)} to review`, n("approved") && `${n("approved")} ready`, n("sent") && `${n("sent")} done`].filter(Boolean).join(", ");
}

function Sequence({ sequence: s, reload, target, write, isWriting }: { sequence: SequenceView; reload: () => Promise<void>; target: string | null; write: () => void; isWriting: boolean }) {
  const { busy, run } = useAction();
  const act = (action: "resume" | "pause" | "stop") => run(action, async () => { await call("POST", `/sequences/${s.id}`, { action }); await reload(); });
  const isOpen = s.status === "active" || s.status === "paused";
  const ready = s.status === "active" ? s.messages.filter((m) => m.status === "draft" && !isUnwritten(m) && !m.checks.some((c) => c.level === "block")) : [];
  const approveAll = () => run("approve", async () => {
    try {
      for (const m of ready) await call("POST", `/messages/${m.id}/approve`);
    } finally {
      await reload();
    }
    return `${plural(ready.length, "text")} approved.`;
  });
  return (
    <>
      <section className="plan">
        <div className="row between">
          <h2>{s.contact.name}<small>{s.contact.title}, {s.company}</small></h2>
          {isOpen && (
            <div className="row">
              {s.status === "paused" ? <button type="button" className="primary" disabled={busy !== null} onClick={() => act("resume")}>Continue</button> : <button type="button" className="quiet" disabled={busy !== null} onClick={() => act("pause")}>Pause</button>}
              <button type="button" className="quiet danger" disabled={busy !== null} onClick={() => confirm("Stop this sequence? The touches that are left are cancelled.") && act("stop")}>Stop</button>
            </div>
          )}
        </div>
        {s.statusReason && <p className="hold">{s.statusReason}</p>}
        <dl>
          <dt>Why now</dt><dd>{s.plan.reason}</dd>
          {s.plan.problem && <><dt>Problem</dt><dd>{s.plan.problem}</dd></>}
          {s.plan.proof && <><dt>Proof</dt><dd>{s.plan.proof}</dd></>}
          {s.plan.ask && <><dt>Question</dt><dd>{s.plan.ask}</dd></>}
        </dl>
      </section>
      {s.messages.map((m) => <Message key={m.id} message={m} reload={reload} isTarget={m.id === target} onWrite={write} writing={isWriting} />)}
      {ready.length > 1 && <div className="approve-all"><button type="button" className="primary" disabled={busy !== null} onClick={approveAll}>Approve all {ready.length} texts for {s.contact.name}</button></div>}
    </>
  );
}

export function Message({ message: m, reload, isTarget, onWrite, writing }: { message: MessageView; reload: () => Promise<void>; isTarget: boolean; onWrite?: () => void; writing?: boolean }) {
  const { reference } = useReference();
  const { busy, run } = useAction();
  const notice = useNotice();
  const box = useRef<HTMLElement>(null);
  const [draft, setDraft] = useState<{ subject: string; body: string } | null>(null);
  useEffect(() => {
    if (isTarget) box.current?.scrollIntoView({ block: "start" });
  }, [isTarget]);

  const isTask = m.channel === "other";
  const unwritten = isUnwritten(m);
  const canEdit = m.status === "draft" || m.status === "approved";
  const isPaused = m.sequenceStatus === "paused";
  const blocked = m.checks.some((c) => c.level === "block");
  const act = (key: string, path: string, body?: unknown, done?: string) => run(key, async () => { await call(path === "" ? "PATCH" : "POST", `/messages/${m.id}${path}`, body); await reload(); return done; });
  const save = () => run("save", async () => { await call("PATCH", `/messages/${m.id}`, draft); await reload(); setDraft(null); });
  const removeClaim = (claim: T.Claim) => act("claim", "", { claims: m.claims.filter((c) => c !== claim) });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m.finalText);
      notice("Copied.");
    } catch {
      notice("The browser did not allow the copy. Select the text and copy it.", "error");
    }
  };
  const mailto = m.channel === "email" && m.contact ? `mailto:${encodeURIComponent(m.contact.email)}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.finalText)}` : null;

  return (
    <article className={`message ${m.status}`} ref={box}>
      <header>
        <div>
          <h3>{m.step > 0 && `${m.step}. `}{nameOf(m)}</h3>
          {!isTask && <p>{m.purpose}</p>}
        </div>
        <div className="right">
          <span className={`status ${m.status}`}>{{ draft: unwritten ? "Planned" : "Draft", approved: isTask ? "Planned" : "Approved", sending: "Not certain", sent: `${isTask || m.channel === "phone" ? "Done" : "Sent"} ${m.sentOn ? shortDay(m.sentOn) : ""}`, cancelled: "Cancelled" }[m.status]}</span>
          {canEdit && <input type="date" aria-label="Planned date" value={m.scheduledOn} min={reference.today} disabled={busy !== null} onChange={(e) => e.target.value && act("date", "", { scheduledOn: e.target.value })} />}
        </div>
      </header>

      {draft ? (
        <div className="form">
          {m.channel === "email" && <input aria-label="Subject" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />}
          <textarea aria-label="Message" rows={Math.max(6, draft.body.split("\n").length + 2)} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
          <div className="row">
            <button type="button" className="primary" disabled={busy !== null} onClick={save}>Save</button>
            <button type="button" onClick={() => setDraft(null)}>Cancel</button>
            {m.status === "approved" && <small>A change to the text removes the approval.</small>}
          </div>
        </div>
      ) : isTask && m.body === m.purpose ? null : unwritten ? (
        <p className="muted">This touch is planned for {dayName(m.scheduledOn)}. It has no text yet.</p>
      ) : (
        <div className="letter">
          {m.subject && <h4>{m.subject}</h4>}
          <div className="body">{m.finalText}</div>
        </div>
      )}

      {m.claims.length > 0 && !draft && (
        <details open={m.status === "draft"}>
          <summary>{plural(m.claims.length, "claim")} with a source</summary>
          <ul className="claims">
            {m.claims.map((c) => (
              <li key={c.text + c.support.quote}>
                <span>{c.text}</span>
                <Quote>{c.support.quote}</Quote>
                <small>{c.support.kind === "proof" ? "From our list of proof" : `From ${m.company}'s sources`}</small>
                {canEdit && <button type="button" className="quiet" disabled={busy !== null} onClick={() => removeClaim(c)}>Remove claim</button>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {canEdit && m.checks.length > 0 && (
        <ul className="checks">
          {m.checks.map((c) => <li key={c.rule + c.detail} className={c.level}><b>{c.rule}.</b> {c.detail}</li>)}
        </ul>
      )}

      {!draft && canEdit && (
        <footer>
          {unwritten && onWrite && <button type="button" className="primary" disabled={busy !== null || writing} onClick={onWrite}>{writing ? "Writing" : "Write the drafts for this person"}</button>}
          {m.status === "draft" && !unwritten && <button type="button" className="primary" disabled={busy !== null || blocked || isPaused} onClick={() => act("approve", "/approve")}>Approve this text</button>}
          {m.status === "approved" && (
            <>
              {reference.mailAddress && m.channel === "email" && (
                <button type="button" className="primary" disabled={busy !== null || isPaused} onClick={() => confirm(`Send this email to ${m.contact?.email} now?`) && run("send", async () => { try { await call("POST", `/messages/${m.id}/send`); } finally { await reload(); } return `Sent to ${m.contact?.name}.`; })}>{busy === "send" ? "Sending" : "Send now"}</button>
              )}
              {mailto && <a className="button" href={mailto}>Open in mail app</a>}
              {!isTask && <button type="button" onClick={copy}>Copy text</button>}
              <button type="button" className={reference.mailAddress && m.channel === "email" ? "" : "primary"} disabled={busy !== null || isPaused} onClick={() => act("sent", "/sent", {}, isTask || m.channel === "phone" ? "Marked as done." : "Marked as sent.")}>{isTask ? "I did this" : m.channel === "phone" ? "I made this call" : reference.mailAddress && m.channel === "email" ? "I sent this myself" : "I sent this"}</button>
            </>
          )}
          <button type="button" className="quiet" onClick={() => setDraft({ subject: m.subject, body: m.body })}>{unwritten ? "Write it myself" : "Edit"}</button>
        </footer>
      )}

      {m.status === "sending" && (
        <footer>
          <p className="hold">The connection broke during sending. Look in your Sent folder.</p>
          <button type="button" disabled={busy !== null} onClick={() => act("settle", "/settle", { wasSent: true })}>It was sent</button>
          <button type="button" disabled={busy !== null} onClick={() => act("settle", "/settle", { wasSent: false })}>It was not sent</button>
        </footer>
      )}

      {m.status === "sent" && m.contact && (
        <footer>
          {m.outcomes.map((o) => <span key={o.id} className="tag">{OUTCOME[o.kind]}, {fullDay(o.happenedOn)}</span>)}
          <select aria-label="Record what happened" value="" disabled={busy !== null} onChange={(e) => act("outcome", "/outcome", { kind: e.target.value }, "Recorded.")}>
            <option value="" disabled>Record what happened</option>
            {Object.entries(OUTCOME).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select>
        </footer>
      )}
    </article>
  );
}
