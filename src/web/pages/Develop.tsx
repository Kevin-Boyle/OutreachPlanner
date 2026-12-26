import { useState } from "react";
import { FIELDS } from "../../shared/fields.ts";
import type * as T from "../../shared/types.ts";
import { call, useData } from "../api.ts";
import { useAction, useReference } from "../ui.tsx";

const BASIS: Record<T.Basis, string> = { you: "You said this", research: "From your research", general: "General knowledge. Check it" };

const STARTS: Record<T.Subject, string[]> = {
  persona: ["Fill the gaps in this persona.", "How is this role different in other industries?", "Which of these pains would a person in this role disagree with?"],
  offering: ["Make the problem more specific.", "Who else could have this problem?", "When should we advise a company not to buy this?"],
  industry: ["Which personas are missing here?", "Which narrower industries should we separate?", "What makes this industry difficult for its leaders?"],
};

/** A conversation about one record. Suggestions change nothing until the person accepts them. */
export function Develop({ subject, subjectId, name }: { subject: T.Subject; subjectId: string; name: string }) {
  const { reference, reloadReference } = useReference();
  const { data: talks, reload } = useData<T.Talk[]>(`/talks?subject=${subject}&subjectId=${encodeURIComponent(subjectId)}`);
  const { busy, run } = useAction();
  const [text, setText] = useState("");
  const isClaude = reference.engine === "claude";
  const say = (words: string) =>
    run("say", async () => {
      await call("POST", "/talks", { subject, subjectId, text: words });
      setText("");
      await Promise.all([reload(), reloadReference()]);
    });
  const decide = (talk: T.Talk, suggestions: T.Suggestion[], accept: boolean, after?: string) =>
    run("decide", async () => {
      try {
        for (const s of suggestions) await call("POST", `/talks/${talk.id}/suggestions/${s.id}`, { accept, after });
      } finally {
        await Promise.all([reload(), reloadReference()]);
      }
    });
  const isWaiting = talks?.at(-1)?.author === "questions" && !talks.at(-1)!.asks;
  return (
    <section className="develop" aria-label={isClaude ? "Work with Claude" : "Questions"}>
      <div className="row between">
        <h2>{isClaude ? "Work with Claude" : "Answer some questions"}</h2>
        {talks && talks.length > 0 && <button type="button" className="quiet" disabled={busy !== null} onClick={() => confirm("Clear this conversation? The changes you accepted stay.") && run("clear", async () => { await call("POST", "/talks/clear", { subject, subjectId }); await reload(); })}>Clear</button>}
      </div>
      {talks?.length === 0 && (isClaude ? (
        <>
          <p className="muted">Say what you know about {name}, or start with a question. You accept or leave out each change.</p>
          <div className="starts">{STARTS[subject].map((s) => <button key={s} type="button" disabled={busy !== null} onClick={() => say(s)}>{s}</button>)}</div>
        </>
      ) : (
        <>
          <p className="muted">The planner asks what you know about {name}, and puts your answers in the right place. With a Claude key, this becomes a conversation in which Claude also suggests what is missing.</p>
          <button type="button" className="primary" disabled={busy !== null} onClick={() => say("")}>Start</button>
        </>
      ))}
      <ol>
        {talks?.map((t) => (
          <li key={t.id} className={t.author === "you" ? "mine" : ""}>
            <p>{t.text}</p>
            {t.suggestions.map((s) => <Card key={s.id} subject={subject} suggestion={s} isBusy={busy !== null} onDecide={(accept, after) => decide(t, [s], accept, after)} />)}
            {t.suggestions.filter((s) => s.status === "open").length > 1 && (
              <button type="button" disabled={busy !== null} onClick={() => decide(t, t.suggestions.filter((s) => s.status === "open"), true)}>Accept all {t.suggestions.filter((s) => s.status === "open").length}</button>
            )}
          </li>
        ))}
      </ol>
      {busy === "say" && isClaude && <p className="muted" role="status">Claude is thinking</p>}
      {talks && (isClaude || talks.length > 0) && !isWaiting && (
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) say(text.trim()); }}>
          <textarea aria-label="Your message" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={isClaude ? "What did you hear, see or want to change?" : 'Your answer, or "skip"'} />
          <button className="primary" disabled={busy !== null || !text.trim()}>{isClaude ? "Send" : "Answer"}</button>
        </form>
      )}
    </section>
  );
}

const ACTION = { add: "Add to", replace: "Change", remove: "Remove from" } as const;

function Card({ subject, suggestion, isBusy, onDecide }: { subject: T.Subject; suggestion: T.Suggestion; isBusy: boolean; onDecide: (accept: boolean, after?: string) => void }) {
  const { change, basis, why, status } = suggestion;
  const [draft, setDraft] = useState<string | null>(null);
  const isEdit = change.kind === "edit";
  const label = isEdit ? `${ACTION[change.action]} "${FIELDS[subject].find((f) => f.key === change.field)?.label}"` : `New ${change.kind}: ${change.draft.name}`;
  return (
    <article className={`suggestion ${status}`}>
      <header><b>{label}</b><small className={basis === "general" ? "hold" : ""}>{BASIS[basis]}</small></header>
      {isEdit ? (
        <>
          {change.before && <p><del>{change.before}</del></p>}
          {draft !== null ? <textarea aria-label="Your wording" rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} /> : change.after && change.action !== "remove" && <p>{change.after}</p>}
        </>
      ) : <Draft change={change} />}
      {basis !== "you" && <small>{why}</small>}
      {status === "open" ? (
        <footer className="row">
          <button type="button" className="primary" disabled={isBusy || draft?.trim() === ""} onClick={() => onDecide(true, draft ?? undefined)}>Accept</button>
          {isEdit && change.action !== "remove" && draft === null && <button type="button" onClick={() => setDraft(change.after)}>Edit</button>}
          <button type="button" className="quiet" disabled={isBusy} onClick={() => onDecide(false)}>Leave out</button>
        </footer>
      ) : <small>{status === "accepted" ? "Accepted" : "Left out"}</small>}
    </article>
  );
}

function Draft({ change }: { change: Exclude<T.Change, { kind: "edit" }> }) {
  if (change.kind === "offering") return <p>{change.draft.problem}</p>;
  if (change.kind === "industry") return <><p>{change.draft.summary}</p><ul>{change.draft.pressures.map((p) => <li key={p}>{p}</li>)}</ul></>;
  const { kind, buyingRole, responsibilities, problems, opportunities } = change.draft;
  return (
    <>
      <p>{[kind, buyingRole].filter(Boolean).join(", ")}. {responsibilities}</p>
      {problems.length > 0 && <><small>Pains</small><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></>}
      {opportunities.length > 0 && <><small>Where you can help</small><ul>{opportunities.map((p) => <li key={p}>{p}</li>)}</ul></>}
    </>
  );
}
