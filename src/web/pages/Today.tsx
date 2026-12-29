import { Link } from "react-router";
import { nameOf } from "../../shared/touches.ts";
import { type TodayView, call, useData } from "../api.ts";
import { Empty, Loading, Page, OUTCOME, dayName, longDay, plural, shortDay, useAction, useIndustryPath, useReference } from "../ui.tsx";

export function Today() {
  const { reference, reloadReference } = useReference();
  const { data, error, reload } = useData<TodayView>(useIndustryPath("/today"));
  const { busy, run } = useAction();
  if (!data) return <Loading error={error} />;
  const { due, drafts, actions, paused, best, toReview, unmet, upcoming, replies, sending, news, batches } = data;
  const checkInbox = () =>
    run("inbox", async () => {
      const { found } = await call<{ found: number }>("POST", "/inbox");
      await Promise.all([reload(), reloadReference()]);
      return found ? `${plural(found, "new message")} about your sequences.` : "No new replies.";
    });
  return (
    <Page title={longDay(reference.today)} lead={`${plural(due.length, "touch", "touches")} to do today, ${plural(upcoming, "more", "more")} approved for the next seven days.`} actions={reference.mailAddress && <button type="button" disabled={busy !== null} onClick={checkInbox}>{busy === "inbox" ? "Reading the inbox" : "Check for replies"}</button>}>
      <div className="columns">
        <div className="stack">
          {replies.length > 0 && (
            <section>
              <h2>Replies to read <span className="count">{replies.length}</span></h2>
              {replies.map((r) => (
                <article key={r.id} className="reply">
                  <header>
                    <Link to={`/campaigns/${r.campaignId}?m=${r.messageId}`}>{r.contact.name}</Link>
                    <small>{r.subject}, {shortDay(r.receivedOn)}</small>
                  </header>
                  <p>{r.text || "The reply has no text."}</p>
                  <select aria-label={`What does the reply from ${r.contact.name} mean?`} value="" disabled={busy !== null} onChange={(e) => run(r.id, async () => { await call("POST", `/messages/${r.messageId}/outcome`, { kind: e.target.value }); await reload(); return "Recorded."; })}>
                    <option value="" disabled>What does it mean?</option>
                    {Object.entries(OUTCOME).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
                  </select>
                </article>
              ))}
            </section>
          )}
          {sending.length > 0 && (
            <section>
              <h2>Check your Sent folder</h2>
              <ul className="list">
                {sending.map((m) => <li key={m.id}><Link to={`/campaigns/${m.campaignId}?m=${m.id}`}>{m.contact?.name}</Link><span>The connection broke while this email was sent.</span></li>)}
              </ul>
            </section>
          )}
          <section>
            <h2>Do today</h2>
            {due.length === 0 && <Empty>Nothing approved is due. {drafts.length > 0 ? "Review the drafts below to fill the calendar." : "Add people to a campaign to get drafts."}</Empty>}
            <ul className="list">
              {due.map((m) => (
                <li key={m.id}>
                  <Link to={`/campaigns/${m.campaignId}?m=${m.id}`}>{m.contact?.name ?? m.campaign}</Link>
                  <span>{nameOf(m)}{m.subject && `: ${m.subject}`}</span>
                  <small>{m.scheduledOn < reference.today ? `Was planned for ${shortDay(m.scheduledOn)}` : m.company}</small>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2>Drafts to review <span className="count">{drafts.length}</span></h2>
            {drafts.length === 0 && <Empty>No drafts are waiting.</Empty>}
            <ul className="list">
              {drafts.slice(0, 6).map((m) => {
                const blocked = m.checks.some((c) => c.level === "block");
                return (
                  <li key={m.id}>
                    <Link to={`/campaigns/${m.campaignId}?m=${m.id}`}>{m.contact?.name ?? "LinkedIn post"}</Link>
                    <span>{m.subject || m.purpose}</span>
                    <small>{nameOf(m)}, {shortDay(m.scheduledOn)}{blocked && <b className="block"> Needs a correction</b>}</small>
                  </li>
                );
              })}
            </ul>
          </section>
          <section>
            <h2>Next steps with people who answered</h2>
            {actions.length === 0 && paused.length === 0 && <Empty>No replies need an action.</Empty>}
            <ul className="list">
              {actions.map((a) => (
                <li key={a.contactId + a.action}>
                  <Link to={`/people?q=${encodeURIComponent(a.person)}`}>{a.person}</Link>
                  <span>{a.action}</span>
                  <small>{a.company}. {a.why} {a.dueOn > reference.today ? `Due ${shortDay(a.dueOn)}.` : "Due now."}</small>
                </li>
              ))}
              {paused.map((s) => (
                <li key={s.id}>
                  <Link to={`/campaigns/${s.campaignId}?s=${s.id}`}>{s.contact.name}</Link>
                  <span>Continue or stop this sequence</span>
                  <small>{s.statusReason}</small>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <div className="stack">
          {batches.length > 0 && (
            <section className="panel">
              <h2>Batches</h2>
              <ul className="plain">
                {batches.map((b) => (
                  <li key={b.id}>
                    <Link to={`/campaigns/${b.campaignId}?tab=batches`}>{b.name}, {b.campaign}</Link>
                    <small>{b.startsOn >= reference.today && !b.hasStarted ? `Starts ${dayName(b.startsOn)}` : `Next touch ${dayName(b.nextOn! < reference.today ? reference.today : b.nextOn!)}`}. {plural(b.people, "person", "people")}{b.toReview > 0 && `, ${b.toReview} to review`}{b.toWrite > 0 && `, ${b.toWrite} without text`}.</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="panel">
            <h2>Best people to add next</h2>
            {best.length === 0 && <Empty>Nobody is ready. Accept a match, then add contacts for that role.</Empty>}
            <ol className="best">
              {best.map((r) => (
                <li key={r.contact.id}>
                  <b className="score">{r.score}</b>
                  <div>
                    <Link to={`/people?q=${encodeURIComponent(r.contact.name)}`}>{r.contact.name}</Link>
                    <small>{r.contact.title}, {r.company.name}</small>
                    <p>{r.signal ? r.signal.title : r.match?.problem}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
          {news.length > 0 && (
            <section className="panel">
              <h2>News to look at</h2>
              <ul className="plain">
                {news.map((f) => <li key={f.id}><Link to={`/companies/${f.companyId}?tab=news`}>{f.title}</Link><small>{f.company}, {shortDay(f.publishedOn)}</small></li>)}
              </ul>
            </section>
          )}
          <section className="panel">
            <h2>Companies that need you</h2>
            {toReview.length === 0 && <Empty>All matches are reviewed.</Empty>}
            <ul className="plain">
              {toReview.map((a) => (
                <li key={a.id}>
                  <Link to={`/companies/${a.id}?tab=${a.toReview ? "matches" : "research"}`}>{a.name}</Link>
                  <small>{a.toReview ? `${plural(a.toReview, "match", "matches")} to accept or reject` : "Sources are saved. Research is not done."}</small>
                </li>
              ))}
            </ul>
          </section>
          {unmet.length > 0 && (
            <section className="panel">
              <h2>Needs that no offering covers</h2>
              <ul className="plain">
                {unmet.map((s) => (
                  <li key={s.id}>
                    <Link to={`/companies/${s.companyId}`}>{s.title}</Link>
                    <small>{s.company}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </Page>
  );
}
