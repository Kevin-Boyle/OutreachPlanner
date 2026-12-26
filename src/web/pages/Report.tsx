import type { Report, ReportRow } from "../../server/report.ts";
import { useData } from "../api.ts";
import { Empty, Loading, Page, plural } from "../ui.tsx";

export function ReportPage() {
  const { data, error } = useData<Report>("/report");
  if (!data) return <Loading error={error} />;
  const { totals } = data;
  return (
    <Page title="Report" lead="Percentages appear only for groups of 20 or more. Results from a small group can change with one more reply.">
      {totals.people === 0 ? <Empty>No messages are marked as sent yet.</Empty> : (
        <>
          <dl className="totals">
            <div><dt>People contacted</dt><dd>{totals.people}</dd><small>at {plural(totals.companies, "company", "companies")}, {plural(totals.messages, "message")}</small></div>
            <div><dt>Replied</dt><dd>{totals.replied}</dd><small>{plural(totals.positive, "positive reply", "positive replies")}</small></div>
            <div><dt>Meetings</dt><dd>{totals.meetings}</dd><small>{plural(totals.opportunities, "opportunity", "opportunities")} opened</small></div>
            <div><dt>Bad addresses</dt><dd>{totals.bounced}</dd><small>people not reached by email</small></div>
          </dl>
          <div className="report">
            <Rows title="By offering" unit="People" rows={data.byOffering} />
            <Rows title="By role" unit="People" rows={data.byPersona} />
            <Rows title="By campaign" unit="People" rows={data.byCampaign} />
            <Rows title="By step in the sequence" unit="Messages" rows={data.byStep} />
            <Rows title="By reason to write" unit="People" rows={data.byReason} />
            <section>
              <h2>What the results can tell you</h2>
              <ul className="plain">{data.findings.map((f) => <li key={f.topic} className={f.isClear ? "" : "muted"}>{f.text}</li>)}</ul>
            </section>
          </div>
          <p className="muted">Open rates are not recorded. Mail programs load images automatically, so an open does not show that a person read the message.</p>
        </>
      )}
      <section>
        <h2>Accepted matches with nobody to write to</h2>
        {data.gaps.length === 0 ? <Empty>Every accepted match has a contact.</Empty> : <ul>{data.gaps.map((g) => <li key={g}>{g}</li>)}</ul>}
      </section>
    </Page>
  );
}

function Rows({ title, unit, rows }: { title: string; unit: string; rows: ReportRow[] }) {
  const share = (n: number, of: number) => <>{n} <span className="muted">of {of}{of >= 20 && ` (${Math.round((n / of) * 100)}%)`}</span></>;
  return (
    <section>
      <h2>{title}</h2>
      <table>
        <thead><tr><th><span className="hidden">Group</span></th><th>{unit}</th><th>Replied</th><th>Positive</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}><td>{r.label}</td><td className="number">{r.contacted}</td><td className="number">{share(r.replied, r.contacted)}</td><td className="number">{share(r.positive, r.contacted)}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
