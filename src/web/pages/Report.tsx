import { type ReactNode, useState } from "react";
import type { Comparison, Lesson, Month, Option, ReportRow } from "../../server/analysis.ts";
import type { Report } from "../../server/report.ts";
import { type Change, MIN_GROUP, changeBetween, sum } from "../../shared/compare.ts";
import { useData } from "../api.ts";
import { Empty, Loading, Page, plural, useIndustryPath, useReference } from "../ui.tsx";

export function ReportPage() {
  const { data, error } = useData<Report>(useIndustryPath("/report"));
  const { reference, industryId } = useReference();
  if (!data) return <Loading error={error} />;
  const { totals } = data;
  const industry = reference.industries.find((i) => i.id === industryId)?.name;
  return (
    <Page title="Report" lead={`${industry ?? "All industries"}. Percentages appear only for groups of ${MIN_GROUP} or more, because one more reply changes a small group too much.`}>
      {totals.people === 0 ? <Empty>No messages are marked as sent yet.</Empty> : (
        <>
          <dl className="totals">
            <div><dt>People contacted</dt><dd>{totals.people}</dd><small>at {plural(totals.companies, "company", "companies")}, {plural(totals.messages, "message")}</small></div>
            <div><dt>Replied</dt><dd>{totals.replied}</dd><small>{plural(totals.positive, "positive reply", "positive replies")}</small></div>
            <div><dt>Meetings</dt><dd>{totals.meetings}</dd><small>{plural(totals.opportunities, "opportunity", "opportunities")} opened</small></div>
            <div><dt>Bad addresses</dt><dd>{totals.bounced}</dd><small>people not reached by email</small></div>
          </dl>
          <Trend key={industryId} months={data.months} comparisons={data.comparisons} />
          <Lessons lessons={data.lessons} industry={industry} />
          <section>
            <h2>What works and what does not</h2>
            <p className="muted">The dot is the share of people who gave a positive reply. The line is where the true share probably is. If two lines overlap, the difference can be chance.</p>
            {data.comparisons.map((c) => <Compare key={c.topic} comparison={c} />)}
          </section>
          <section className="report">
            {data.byIndustry.length > 1 && <Rows title="By industry" unit="People" rows={data.byIndustry} />}
            <Rows title="By role" unit="People" rows={data.byPersona} />
            <Rows title="By campaign" unit="People" rows={data.byCampaign} />
            <Rows title="By step in the sequence" unit="Messages" rows={data.byStep} />
          </section>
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

const LESSON_GROUPS: { kind: Lesson["kind"]; title: string }[] = [
  { kind: "shared", title: "Works in more than one industry" },
  { kind: "single", title: "Works in one industry" },
  { kind: "try", title: "Worked elsewhere, worth a try" },
];

function Lessons({ lessons, industry }: { lessons: Lesson[]; industry: string | undefined }) {
  return (
    <section>
      <h2>Lessons so far</h2>
      {lessons.length === 0 ? <Empty>No clear lesson{industry && ` for ${industry.toLowerCase()}`} yet. Two groups need {MIN_GROUP} people each before the planner compares them.</Empty> : (
        <>
          <p className="muted">These differences are probably not chance, but something else can be the cause. Claude gets them when it writes a draft.</p>
          <div className="lessons">
            {LESSON_GROUPS.map(({ kind, title }) => {
              const found = lessons.filter((l) => l.kind === kind);
              return found.length > 0 && (
                <div key={kind}><h3>{title}</h3><ul>{found.map((l) => <li key={l.text}>{l.text}</li>)}</ul></div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

const CHANGE: Record<Change, string> = { up: "Rising", down: "Falling", none: "No clear change", unknown: "Too few to say" };

/** Compares the last six months with the six months before them. */
function halves(months: Month[]) {
  const earlier = sum(months.slice(0, 6));
  const recent = sum(months.slice(6));
  return { earlier, recent, change: changeBetween(earlier, recent) };
}

const SERIES = [
  { key: "positive", label: "Positive reply", color: "#0c4a60" },
  { key: "other", label: "Other reply", color: "#48849d" },
  { key: "none", label: "No reply", color: "#9ab6c4" },
] as const;
const WIDTH = 900;
const HEIGHT = 210;
const LEFT = 30;

function Trend({ months: all, comparisons }: { months: Month[]; comparisons: Comparison[] }) {
  const [choice, setChoice] = useState("");
  const [shown, setShown] = useState<Month | null>(null);
  const [topic, label] = choice.split("/");
  const parts = comparisons.find((c) => c.topic === topic)?.industries.flatMap((i) => i.options.filter((o) => o.label === label)) ?? [];
  const months = choice ? all.map((m, i) => ({ month: m.month, ...sum(parts.map((o) => o.months[i]!)) })) : all;
  // The height does not change with the choice, so two choices can be compared.
  const top = Math.max(4, Math.ceil(Math.max(...all.map((m) => m.contacted)) / 4) * 4);
  const scale = (n: number) => (n / top) * (HEIGHT - 20);
  const slot = (WIDTH - LEFT) / months.length;
  const { earlier, recent, change } = halves(months);
  return (
    <section>
      <div className="row between">
        <h2>Replies by month</h2>
        <label className="row">Show
          <select value={choice} onChange={(e) => setChoice(e.target.value)}>
            <option value="">Everyone</option>
            {comparisons.map((c) => (
              <optgroup key={c.topic} label={c.title}>
                {[...new Set(c.industries.flatMap((i) => i.options.map((o) => o.label)))].map((o) => <option key={o} value={`${c.topic}/${o}`}>{o}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
      <p className="muted">{CHANGE[change]}. Positive replies in the last six months: {recent.positive} of {recent.contacted} people. In the six months before: {earlier.positive} of {earlier.contacted}.</p>
      <div className="chart">
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT + 26}`} role="group" aria-label="People contacted each month, by reply">
          {[0, top / 2, top].map((n) => (
            <g key={n}><line className="grid" x1={LEFT} x2={WIDTH} y1={HEIGHT - scale(n)} y2={HEIGHT - scale(n)} /><text x={LEFT - 8} y={HEIGHT - scale(n) + 4} textAnchor="end">{n}</text></g>
          ))}
          {months.map((m, i) => {
            const x = LEFT + i * slot;
            const values = { positive: m.positive, other: m.replied - m.positive, none: m.contacted - m.replied };
            let y = HEIGHT;
            return (
              <g key={m.month} tabIndex={0} aria-label={describe(m)} onMouseEnter={() => setShown(m)} onMouseLeave={() => setShown(null)} onFocus={() => setShown(m)} onBlur={() => setShown(null)}>
                {SERIES.map(({ key, color }) => {
                  const height = scale(values[key]);
                  y -= height;
                  return height > 0 && <rect key={key} x={x + slot / 2 - 15} y={y} width={30} height={Math.max(1, height - 2)} rx={2} fill={color} />;
                })}
                {scale(m.positive) > 18 && <text className="value" x={x + slot / 2} y={HEIGHT - scale(m.positive) / 2 + 5} textAnchor="middle">{m.positive}</text>}
                <text x={x + slot / 2} y={HEIGHT + 19} textAnchor="middle">{monthName(m.month)}</text>
                <rect className="hit" x={x} y={0} width={slot} height={HEIGHT} />
              </g>
            );
          })}
        </svg>
        <p className="legend">{SERIES.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</p>
        <p className="readout" aria-live="polite">{shown ? describe(shown) : "A person is in the month of their first message, and is added after 14 days or at the first reply."}</p>
      </div>
    </section>
  );
}

const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
const describe = (m: Month) => `${monthName(m.month)} ${m.month.slice(0, 4)}: ${m.contacted} contacted, ${m.replied} replied, ${m.positive} positive.`;

function Compare({ comparison: { title, industries } }: { comparison: Comparison }) {
  // All industries use one scale, so the dots can be compared from one table to the next.
  const top = Math.max(0.1, ...industries.flatMap((i) => i.options.map((o) => o.range?.[1] ?? 0)));
  const percent = (n: number) => `${(n / top) * 100}%`;
  return (
    <div className="compare">
      <h3>{title}</h3>
      <div>
        {industries.map(({ id, name, options, finding }) => (
          <div key={id}>
            <h4>{name}</h4>
            <table>
              <thead><tr><th><span className="hidden">Group</span></th><th><span className="hidden">Likely range</span></th><th>Positive</th><th>Last six months</th></tr></thead>
              <tbody>
                {options.map((o) => (
                  <tr key={o.label}>
                    <td>{o.label}<Verdict option={o} best={finding.best} worst={finding.worst} /></td>
                    <td>{o.range ? <span className="interval" role="img" aria-label={rangeText(o.range)} title={rangeText(o.range)}><i style={{ left: percent(o.range[0]), width: percent(o.range[1] - o.range[0]) }} /><b style={{ left: percent(o.positive / o.contacted) }} /></span> : <small>Too few to compare</small>}</td>
                    <td className="number"><Share n={o.positive} of={o.contacted} /></td>
                    <td><Recent months={o.months} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!finding.isClear && <p>{finding.text}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}

const rangeText = ([low, high]: [number, number]) => `Probably between ${Math.round(low * 100)}% and ${Math.round(high * 100)}%`;

function Verdict({ option, best, worst }: { option: Option; best?: string | undefined; worst?: string | undefined }): ReactNode {
  if (option.label === best) return <small className="ok">Works better</small>;
  return option.label === worst && <small className="hold">Works less well</small>;
}

function Recent({ months }: { months: Month[] }) {
  const { earlier, recent, change } = halves(months);
  return <>{CHANGE[change]}<small className="number">{recent.positive} of {recent.contacted}, was {earlier.positive} of {earlier.contacted}</small></>;
}

const Share = ({ n, of }: { n: number; of: number }) => <>{n} <span className="muted">of {of}{of >= MIN_GROUP && ` (${Math.round((n / of) * 100)}%)`}</span></>;

function Rows({ title, unit, rows }: { title: string; unit: string; rows: ReportRow[] }) {
  return (
    <section>
      <h2>{title}</h2>
      <table>
        <thead><tr><th><span className="hidden">Group</span></th><th>{unit}</th><th>Replied</th><th>Positive</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}><td>{r.label}</td><td className="number">{r.contacted}</td><td className="number"><Share n={r.replied} of={r.contacted} /></td><td className="number"><Share n={r.positive} of={r.contacted} /></td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
