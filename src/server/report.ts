import type { Tally } from "../shared/compare.ts";
import { within } from "../shared/catalog.ts";
import type * as T from "../shared/types.ts";
import { type Attempt, type Comparison, type Lesson, type Month, REPLIES, type ReportRow, attempts, byMonth, lessonsFrom, tally } from "./analysis.ts";
import { addDays, today } from "../shared/dates.ts";
import { LATER_DAYS } from "./rank.ts";
import type { Workflow } from "./workflow.ts";

export interface Report {
  totals: Tally & { companies: number; people: number; messages: number; meetings: number; opportunities: number; bounced: number };
  months: Month[];
  comparisons: Comparison[];
  lessons: Lesson[];
  byIndustry: ReportRow[];
  byPersona: ReportRow[];
  byCampaign: ReportRow[];
  /** The step that each reply came after. */
  byStep: ReportRow[];
  gaps: string[];
}

/** Counts people, not messages, except in `byStep`. A person who had three emails and one reply is one reply. */
export function buildReport({ store }: Workflow, industryId?: string): Report {
  const everyone = attempts(store);
  const industries = store.all("industries");
  const scope = industryId ? within(industries, industryId) : null;
  const isHere = (id: string) => !scope || scope.has(id);
  const rows = everyone.filter((r) => isHere(r.company.industryId));
  const personas = store.all("personas").filter((p) => isHere(p.industryId));
  const companies = store.all("companies").filter((c) => isHere(c.industryId));
  const { compared, found } = lessonsFrom(store, everyone.filter((r) => r.isSettled));

  const group = (keys: { id: string; name: string }[], keyOf: (row: Attempt) => string | null): ReportRow[] =>
    keys.map(({ id, name }) => ({ label: name, ...tally(rows.filter((r) => keyOf(r) === id)) })).filter((r) => r.contacted > 0);
  const count = (kind: T.OutcomeKind) => rows.filter((r) => r.kinds.has(kind)).length;

  const bySequence = new Map(rows.map((r) => [r.sequenceId, r]));
  const sent = store.all("messages").filter((m) => m.status === "sent" && bySequence.has(m.sequenceId ?? ""));
  return {
    totals: {
      ...tally(rows),
      companies: new Set(rows.map((r) => r.company.id)).size,
      people: new Set(rows.map((r) => r.contact.id)).size,
      messages: sent.length,
      meetings: count("meeting"),
      opportunities: count("opportunity"),
      bounced: count("bounce"),
    },
    months: byMonth(rows.filter((r) => r.isSettled)),
    comparisons: compared.map((c) => ({ ...c, industries: c.industries.filter((i) => isHere(i.id)) })),
    lessons: found.filter((l) => l.industryIds.some(isHere)),
    byIndustry: group(industries, (r) => r.company.industryId),
    byPersona: group(personas.map((p) => ({ id: p.id, name: scope?.size === 1 ? p.name : `${p.name}, ${industries.find((i) => i.id === p.industryId)!.name.toLowerCase()}` })), (r) => r.contact.personaId),
    byCampaign: group(store.all("campaigns"), (r) => r.campaignId),
    byStep: stepRows(sent, store.all("outcomes"), bySequence),
    gaps: coverageGaps(companies, store.all("matches"), store.all("contacts"), personas),
  };
}

function stepRows(sent: T.Message[], outcomes: T.Outcome[], bySequence: Map<string, Attempt>): ReportRow[] {
  const messages = new Map(sent.map((m) => [m.id, m]));
  const firstReply = new Map<string, T.Message>();
  for (const o of outcomes) {
    const message = messages.get(o.messageId);
    if (message && REPLIES.includes(o.kind) && !firstReply.has(message.sequenceId!)) firstReply.set(message.sequenceId!, message);
  }
  return [...new Set(sent.map((m) => m.step))].sort((a, b) => a - b).map((step) => {
    const answered = [...firstReply].filter(([, m]) => m.step === step);
    return {
      label: `Touch ${step}`,
      contacted: sent.filter((m) => m.step === step).length,
      replied: answered.length,
      positive: answered.filter(([id]) => bySequence.get(id)!.positive).length,
    };
  });
}

/** Roles that have an accepted match but no person to write to. */
function coverageGaps(companies: T.Company[], matches: T.Match[], contacts: T.Contact[], personas: T.Persona[]): string[] {
  const gaps = new Set<string>();
  for (const match of matches) {
    const company = companies.find((c) => c.id === match.companyId)?.name;
    if (!company) continue;
    if (match.status !== "accepted" || !match.offeringId) continue;
    const reachable = contacts.some((c) => c.companyId === match.companyId && c.personaId === match.personaId && !c.optedOut);
    if (reachable) continue;
    const persona = personas.find((p) => p.id === match.personaId)?.name;
    gaps.add(`${company}: no contact for ${persona}`);
  }
  return [...gaps];
}

export interface NextAction {
  contactId: string;
  person: string;
  company: string;
  action: string;
  why: string;
  dueOn: string;
}

/** Fixed rules, so the person can see why each suggestion is in the list. */
export function nextActions({ store }: Workflow): NextAction[] {
  const latest = new Map<string, T.Outcome[]>();
  for (const o of store.all("outcomes")) latest.set(o.contactId, [...(latest.get(o.contactId) ?? []), o]);
  const actions: NextAction[] = [];
  for (const [contactId, outcomes] of latest) {
    const contact = store.get("contacts", contactId);
    if (contact.optedOut) continue;
    const company = store.get("companies", contact.companyId).name;
    const last = outcomes.at(-1)!;
    const kinds = new Set(outcomes.map((o) => o.kind));
    const add = (action: string, why: string, dueOn: string) => actions.push({ contactId, person: contact.name, company, action, why, dueOn });
    if (kinds.has("opportunity") || last.kind === "not interested") continue;
    if (kinds.has("meeting")) add("Record what came from the meeting", "A meeting was booked, and no opportunity or refusal is recorded.", addDays(last.happenedOn, 7));
    else if (last.kind === "interested") add("Answer and offer two times to talk", "This person said they are interested.", last.happenedOn);
    else if (last.kind === "later") add("Write again with a new reason", "This person asked you to come back later.", addDays(last.happenedOn, LATER_DAYS));
    else if (last.kind === "wrong person") add("Add the right person", "This person said that someone else owns the subject.", last.happenedOn);
    else if (last.kind === "bounce") add("Find a new address", "The email address did not work.", last.happenedOn);
  }
  return actions.filter((a) => a.dueOn <= addDays(today(), 30)).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}
