import { useState } from "react";
import { CHANNEL, FILL_INS, PURPOSE, nameOf } from "../../shared/touches.ts";
import type * as T from "../../shared/types.ts";
import { type CampaignView, call } from "../api.ts";
import { Dialog, Empty, Field, plural, useAction } from "../ui.tsx";

type Effect = { changed: number; kept: number };
const CHANNELS = ["email", "linkedin_invite", "linkedin", "phone", "other"] as const;

export function Touches({ data, reload }: { data: CampaignView; reload: () => Promise<void> }) {
  const { campaign, sequences } = data;
  const { busy, run } = useAction();
  const [open, setOpen] = useState<T.Touch | "add" | null>(null);
  const touches = campaign.touches.filter((t) => !t.removed);
  const messages = sequences.flatMap((s) => s.messages);
  const count = (touch: T.Touch) => {
    const mine = messages.filter((m) => m.touchId === touch.id);
    return { sent: mine.filter((m) => m.status === "sent").length, planned: mine.filter((m) => m.status === "draft" || m.status === "approved").length };
  };
  const setDay = (touch: T.Touch, value: string) => {
    const day = Number(value);
    if (value === "" || day === touch.day) return;
    run(touch.id, async () => {
      const { changed, kept } = await call<Effect>("PATCH", `/campaigns/${campaign.id}/touches/${touch.id}`, { day });
      await reload();
      return changed + kept > 0 ? `${plural(changed, "planned touch", "planned touches")} moved.${kept ? ` ${kept} with a date that you set stayed.` : ""}` : undefined;
    });
  };
  const remove = (touch: T.Touch) => {
    const { sent, planned } = count(touch);
    if (planned > 0 && !confirm(`Remove this touch? ${plural(planned, "planned message is", "planned messages are")} deleted.${sent ? ` The ${sent} that you sent stay in the history.` : ""}`)) return;
    run(touch.id, async () => { await call("DELETE", `/campaigns/${campaign.id}/touches/${touch.id}`); await reload(); });
  };
  return (
    <>
      {touches.length === 0 && <Empty>This campaign has no touches. Add the first one, and then add people.</Empty>}
      <ol className="touches">
        {touches.map((t, i) => {
          const { sent, planned } = count(t);
          return (
            <li key={t.id}>
              <label className="touch-day">
                <input type="number" min={0} max={250} key={t.day} defaultValue={t.day} disabled={busy !== null} aria-label={`Weekdays after the start for touch ${i + 1}`} onBlur={(e) => setDay(t, e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
                <small>{t.day === 0 ? "start day" : t.day === 1 ? "weekday later" : "weekdays later"}</small>
              </label>
              <div className={`touch ${t.channel}`}>
                <div>
                  <h3>{i + 1}. {nameOf(t)}</h3>
                  {t.channel !== "other" && <p>{t.purpose}</p>}
                  <small>
                    {t.channel === "other" ? "A task for you" : t.body ? "Your text for everybody" : "The planner writes a text for each person"}
                    {sent + planned > 0 && `. ${planned} planned, ${sent} done`}
                  </small>
                </div>
                <div className="row">
                  <button type="button" className="quiet" onClick={() => setOpen(t)}>Edit</button>
                  <button type="button" className="quiet danger" disabled={busy !== null} onClick={() => remove(t)}>Remove</button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <button type="button" className={touches.length ? "" : "primary"} onClick={() => setOpen("add")}>Add touch</button>
      {open && <EditTouch campaign={campaign} touch={open === "add" ? null : open} hasPeople={sequences.length > 0} onClose={() => setOpen(null)} onDone={async () => { setOpen(null); await reload(); }} />}
    </>
  );
}

function EditTouch({ campaign, touch, hasPeople, onClose, onDone }: { campaign: T.Campaign; touch: T.Touch | null; hasPeople: boolean; onClose: () => void; onDone: () => Promise<void> }) {
  const { busy, run } = useAction();
  const lastDay = Math.max(-3, ...campaign.touches.filter((t) => !t.removed).map((t) => t.day));
  const [form, setForm] = useState({ channel: touch?.channel ?? ("email" as T.Touch["channel"]), day: String(touch?.day ?? lastDay + 3), purpose: touch?.purpose ?? "", subject: touch?.subject ?? "", body: touch?.body ?? "" });
  const [isOwn, setOwn] = useState(Boolean(touch?.body));
  const isTask = form.channel === "other";
  const save = () => run("save", async () => {
    const text = isOwn && !isTask ? { subject: form.channel === "email" ? form.subject : "", body: form.body } : { subject: "", body: "" };
    const { channel, purpose } = form;
    const input = { day: Number(form.day), purpose, ...text };
    const { changed, kept } = touch
      ? await call<Effect>("PATCH", `/campaigns/${campaign.id}/touches/${touch.id}`, input)
      : await call<Effect>("POST", `/campaigns/${campaign.id}/touches`, { channel, ...input });
    await onDone();
    if (!hasPeople) return;
    if (touch) return `Saved. ${plural(changed, "planned touch", "planned touches")} changed${kept ? `, and ${kept} that you edited, approved or dated stayed` : ""}.`;
    return `Added for ${plural(changed, "person", "people")}.${kept ? ` ${kept} already passed that day.` : ""}`;
  });
  return (
    <Dialog title={touch ? "Edit touch" : "Add touch"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="pair">
          <Field label="Channel">
            <select value={form.channel} disabled={touch !== null} onChange={(e) => setForm({ ...form, channel: e.target.value as T.Touch["channel"] })}>
              {CHANNELS.map((c) => <option key={c} value={c}>{c === "other" ? "Other, such as a letter or an event" : CHANNEL[c]}</option>)}
            </select>
          </Field>
          <Field label="Weekdays after the start" hint="0 is the day that a person starts"><input type="number" required min={0} max={250} value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} /></Field>
        </div>
        <Field label={isTask ? "What you will do" : "What this touch is for"} hint={isTask ? "For example: mail the printed guide" : "Leave it empty to use the suggestion"}>
          <input required={isTask} placeholder={PURPOSE[form.channel]} value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} />
        </Field>
        {!isTask && (
          <fieldset className="choices">
            <legend>Who writes the text?</legend>
            <label className="check"><input type="radio" name="own" checked={!isOwn} onChange={() => setOwn(false)} />The planner, for each person</label>
            <label className="check"><input type="radio" name="own" checked={isOwn} onChange={() => setOwn(true)} />I do, once for everybody</label>
          </fieldset>
        )}
        {isOwn && !isTask && (
          <>
            {form.channel === "email" && <Field label="Subject"><input required value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>}
            <Field label="Text" hint={`These change for each person: ${FILL_INS.map((f) => `{${f}}`).join(", ")}`}><textarea required rows={8} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></Field>
          </>
        )}
        {hasPeople && !touch && <p className="muted">Everybody who has not passed this day gets the new touch. Nobody gets a date in the past.</p>}
        {hasPeople && touch && <p className="muted">Messages that you sent, approved, edited or dated by hand keep their text or date.</p>}
        <button className="primary" disabled={busy !== null}>{touch ? "Save" : "Add touch"}</button>
      </form>
    </Dialog>
  );
}
