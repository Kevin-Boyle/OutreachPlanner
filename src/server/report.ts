import type * as T from "../shared/types.ts";
import { addDays, today } from "./dates.ts";
import { LATER_DAYS } from "./rank.ts";
import type { Workflow } from "./workflow.ts";

const REPLIES: T.OutcomeKind[] = ["interested", "later", "wrong person", "not interested", "meeting", "opportunity"];
const POSITIVE: T.OutcomeKind[] = ["interested", "meeting", "opportunity"];

export interface ReportRow {
  label: string;
  contacted: number;
  replied: number;
  positive: number;
}

/** A difference that is unlikely to be chance, or a note that there is not enough data. */
export interface Finding {
  topic: string;
  text: string;
  isClear: boolean;
}

export interface Report {
  totals: { companies: number; people: number; messages: number; replied: number; positive: number; meetings: number; opportunities: number; bounced: number };
  byOffering: ReportRow[];
  byPersona: ReportRow[];
  byCampaign: ReportRow[];
  /** The step that each reply came after. */
  byStep: ReportRow[];
  /** Did the message have a recent event as its reason? */
  byReason: ReportRow[];
  findings: Finding[];
  gaps: string[];
}

/** Counts people, not messages, except in `byStep`. A person who had three emails and one reply is one reply. */
export function buildReport({ store }: Workflow): Report {
  const contacts = new Map(store.all("contacts").map((c) => [c.id, c]));
  const companies = store.all("companies");
  const personas = store.all("personas");
  const offerings = store.all("offerings");
  const campaigns = new Map(store.all("campaigns").map((c) => [c.id, c]));
  const sequences = new Map(store.all("sequences").map((s) => [s.id, s]));
  const outcomes = store.all("outcomes");
  const matches = new Map(store.all("matches").map((m) => [m.id, m]));
  const sent = store.all("messages").filter((m) => m.status === "sent" && m.sequenceId);

  const people = new Map<string, { contact: T.Contact; campaign: T.Campaign; hasEvent: boolean; kinds: Set<T.OutcomeKind> }>();
  for (const m of sent) {
    const contact = contacts.get(sequences.get(m.sequenceId!)!.contactId)!;
    people.set(m.sequenceId!, { contact, campaign: campaigns.get(m.campaignId)!, hasEvent: matches.get(sequences.get(m.sequenceId!)!.matchId)?.signalId != null, kinds: people.get(m.sequenceId!)?.kinds ?? new Set() });
  }
  const sequenceOf = new Map(sent.map((m) => [m.id, m.sequenceId!]));
  for (const o of outcomes) people.get(sequenceOf.get(o.messageId) ?? "")?.kinds.add(o.kind);

  const has = (kinds: Set<T.OutcomeKind>, wanted: T.OutcomeKind[]) => wanted.some((k) => kinds.has(k));
  const rows = [...people.values()];
  const group = (keys: { id: string; name: string }[], keyOf: (row: (typeof rows)[number]) => string | null): ReportRow[] =>
    keys
      .map(({ id, name }) => {
        const members = rows.filter((r) => keyOf(r) === id);
        return {
          label: name,
          contacted: members.length,
          replied: members.filter((r) => has(r.kinds, REPLIES)).length,
          positive: members.filter((r) => has(r.kinds, POSITIVE)).length,
        };
      })
      .filter((r) => r.contacted > 0);

  const firstReply = new Map<string, T.Outcome>();
  for (const o of outcomes) if (REPLIES.includes(o.kind)) {
    const key = sequenceOf.get(o.messageId);
    if (key && !firstReply.has(key)) firstReply.set(key, o);
  }
  const steps = [...new Set(sent.map((m) => m.step))].sort((a, b) => a - b);
  const byStep = steps.map((step) => {
    const atStep = sent.filter((m) => m.step === step);
    const ids = new Set(atStep.map((m) => m.id));
    const replies = [...firstReply.entries()].filter(([, o]) => ids.has(o.messageId));
    return {
      label: `Step ${step}`,
      contacted: atStep.length,
      replied: replies.length,
      positive: replies.filter(([key]) => has(people.get(key)!.kinds, POSITIVE)).length,
    };
  });

  const byOffering = group(offerings, (r) => r.campaign.offeringId);
  const byPersona = group(personas, (r) => r.contact.personaId);

  const count = (kinds: T.OutcomeKind[]) => rows.filter((r) => has(r.kinds, kinds)).length;
  return {
    totals: {
      companies: new Set(rows.map((r) => r.contact.companyId)).size,
      people: new Set(rows.map((r) => r.contact.id)).size,
      messages: sent.length,
      replied: count(REPLIES),
      positive: count(POSITIVE),
      meetings: count(["meeting"]),
      opportunities: count(["opportunity"]),
      bounced: count(["bounce"]),
    },
    byOffering,
    byPersona,
    byCampaign: group([...campaigns.values()], (r) => r.campaign.id),
    byStep,
    byReason: group(REASONS, (r) => (r.hasEvent ? "event" : "none")),
    findings: [compare("offering", byOffering), compare("role", byPersona), compare("reason to write", group(REASONS, (r) => (r.hasEvent ? "event" : "none")))],
    gaps: coverageGaps(companies, store.all("matches"), [...contacts.values()], personas),
  };
}

const REASONS = [
  { id: "event", name: "Wrote about a recent event" },
  { id: "none", name: "No recent event" },
];

/** With fewer people than this, one more reply changes the result too much. */
export const MIN_GROUP = 20;

/** Compares the best and worst groups. It reports a difference only if their likely ranges do not overlap. */
export function compare(topic: string, rows: ReportRow[]): Finding {
  const enough = rows.filter((r) => r.contacted >= MIN_GROUP).sort((a, b) => b.positive / b.contacted - a.positive / a.contacted);
  const [best, worst] = [enough[0], enough.at(-1)];
  if (!best || !worst || best === worst) {
    return { topic, isClear: false, text: `Not enough people to compare by ${topic}. At least two groups need ${MIN_GROUP} people each.` };
  }
  const words = (r: ReportRow) => `"${r.label}" (${r.positive} of ${r.contacted})`;
  if (likelyRange(best.positive, best.contacted)[0] > likelyRange(worst.positive, worst.contacted)[1]) {
    return { topic, isClear: true, text: `${words(best)} got more positive replies than ${words(worst)}. The difference is probably not chance, but something other than the ${topic} can be the cause.` };
  }
  return { topic, isClear: false, text: `No clear difference by ${topic}: ${words(best)} and ${words(worst)} are too close to separate.` };
}

/** The Wilson 95% interval for a rate. It stays correct when the counts are small. */
export function likelyRange(hits: number, total: number): [low: number, high: number] {
  const z = 1.96;
  const rate = hits / total;
  const center = rate + z ** 2 / (2 * total);
  const spread = z * Math.sqrt((rate * (1 - rate)) / total + z ** 2 / (4 * total ** 2));
  return [(center - spread) / (1 + z ** 2 / total), (center + spread) / (1 + z ** 2 / total)];
}

/** Roles that have an accepted match but no person to write to. */
function coverageGaps(companies: T.Company[], matches: T.Match[], contacts: T.Contact[], personas: T.Persona[]): string[] {
  const gaps = new Set<string>();
  for (const match of matches) {
    if (match.status !== "accepted" || !match.offeringId) continue;
    const reachable = contacts.some((c) => c.companyId === match.companyId && c.personaId === match.personaId && !c.optedOut);
    if (reachable) continue;
    const company = companies.find((c) => c.id === match.companyId)?.name;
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
    if (kinds.has("opportunity")) continue;
    if (kinds.has("meeting")) add("Record what came from the meeting", "A meeting was booked, and no opportunity or refusal is recorded.", addDays(last.happenedOn, 7));
    else if (last.kind === "interested") add("Answer and offer two times to talk", "This person said they are interested.", last.happenedOn);
    else if (last.kind === "later") add("Write again with a new reason", "This person asked you to come back later.", addDays(last.happenedOn, LATER_DAYS));
    else if (last.kind === "wrong person") add("Add the right person", "This person said that someone else owns the subject.", last.happenedOn);
    else if (last.kind === "bounce") add("Find a new address", "The email address did not work.", last.happenedOn);
  }
  return actions.filter((a) => a.dueOn <= addDays(today(), 30)).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}
