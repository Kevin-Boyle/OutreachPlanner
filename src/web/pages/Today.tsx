import { Link } from "react-router";
import { type TodayView, useData } from "../api.ts";
import { CHANNEL, Empty, Loading, Page, longDay, plural, shortDay, useReference } from "../ui.tsx";

export function Today() {
  const { reference } = useReference();
  const { data, error } = useData<TodayView>("/today");
  if (!data) return <Loading error={error} />;
  const { due, drafts, actions, paused, best, toReview, unmet, upcoming } = data;
  return (
    <Page title={longDay(reference.today)} lead={`${plural(due.length, "message")} to send today, ${plural(upcoming, "more", "more")} approved for the next seven days.`}>
      <div className="columns">
        <div className="stack">
          <section>
            <h2>Send today</h2>
            {due.length === 0 && <Empty>Nothing approved is due. {drafts.length > 0 ? "Review the drafts below to fill the calendar." : "Add people to a campaign to get drafts."}</Empty>}
            <ul className="list">
              {due.map((m) => (
                <li key={m.id}>
                  <Link to={`/campaigns/${m.campaignId}?m=${m.id}`}>{m.contact?.name ?? m.campaign}</Link>
                  <span>{CHANNEL[m.channel]}{m.subject && `: ${m.subject}`}</span>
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
                    <small>{CHANNEL[m.channel]}, {shortDay(m.scheduledOn)}{blocked && <b className="block"> Needs a correction</b>}</small>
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
