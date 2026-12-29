import { MIN_GROUP, type Tally, isHigher, likelyRange } from "../shared/compare.ts";
import { personasOf } from "../shared/catalog.ts";
import type * as T from "../shared/types.ts";
import { addDays, today } from "../shared/dates.ts";
import type { Store } from "./db.ts";

export const REPLIES: T.OutcomeKind[] = ["interested", "later", "wrong person", "not interested", "meeting", "opportunity"];
export const POSITIVE: T.OutcomeKind[] = ["interested", "meeting", "opportunity"];

/** A person who got the first message after this many days ago can still answer. */
const SETTLE_DAYS = 14;
const MONTHS = 12;
const SHORT_WORDS = 100;

export interface ReportRow extends Tally {
  label: string;
}
export interface Month extends Tally {
  month: string;
}
export interface Option extends ReportRow {
  /** The likely range of the positive rate, or null if the group is too small. */
  range: [low: number, high: number] | null;
  months: Month[];
}
export interface Finding {
  topic: string;
  text: string;
  isClear: boolean;
  best?: string;
  worst?: string;
}
export interface Comparison {
  topic: string;
  title: string;
  industries: { id: string; name: string; options: Option[]; finding: Finding }[];
}
/** "shared" is clear in two or more industries, "single" in one, and "try" is clear elsewhere but not tested here. */
export interface Lesson {
  kind: "shared" | "single" | "try";
  topic: string;
  text: string;
  industryIds: string[];
}

/** One person in one sequence, with what the sequence had in it. */
export interface Attempt {
  sequenceId: string;
  contact: T.Contact;
  company: T.Company;
  campaignId: string;
  startedOn: string;
  kinds: Set<T.OutcomeKind>;
  replied: boolean;
  positive: boolean;
  /** False while the person has had too little time to answer. Comparisons leave this person out. */
  isSettled: boolean;
  traits: Record<Topic, string | null>;
}

const TOPICS = {
  reason: { title: "Reason to write", topic: "reason to write" },
  length: { title: "Length of the first email", topic: "length of the first email" },
  offering: { title: "Offering", topic: "offering" },
  role: { title: "Kind of role", topic: "kind of role" },
} as const;
type Topic = keyof typeof TOPICS;

const RECENT_EVENT = "Recent event";

export function attempts(store: Store): Attempt[] {
  const by = <R extends { id: string }>(rows: R[]) => new Map(rows.map((r) => [r.id, r]));
  const contacts = by(store.all("contacts"));
  const companies = by(store.all("companies"));
  const personas = by(store.all("personas"));
  const offerings = by(store.all("offerings"));
  const campaigns = by(store.all("campaigns"));
  const matches = by(store.all("matches"));
  const signals = by(store.all("signals"));
  const sent = Map.groupBy(store.all("messages").filter((m) => m.status === "sent" && m.sequenceId), (m) => m.sequenceId!);
  const outcomes = Map.groupBy(store.all("outcomes"), (o) => o.messageId);

  const settled = addDays(today(), -SETTLE_DAYS);

  return store.all("sequences").flatMap((sequence) => {
    const messages = sent.get(sequence.id)?.sort((a, b) => a.step - b.step);
    if (!messages) return [];
    const contact = contacts.get(sequence.contactId)!;
    const startedOn = messages.map((m) => m.sentOn!).sort()[0]!;
    const kinds = new Set(messages.flatMap((m) => outcomes.get(m.id) ?? []).map((o) => o.kind));
    const signal = signals.get(matches.get(sequence.matchId)?.signalId ?? "");
    const email = messages.find((m) => m.channel === "email");
    const replied = REPLIES.some((k) => kinds.has(k));
    return {
      sequenceId: sequence.id, contact, company: companies.get(contact.companyId)!, campaignId: sequence.campaignId, startedOn, kinds,
      replied,
      isSettled: replied || startedOn <= settled,
      positive: POSITIVE.some((k) => kinds.has(k)),
      traits: {
        // A match can get a new event later. That event was not the reason for this message.
        reason: signal && signal.happenedOn <= startedOn ? RECENT_EVENT : "No recent event",
        length: email ? (email.body.trim().split(/\s+/).length <= SHORT_WORDS ? `${SHORT_WORDS} words or fewer` : `More than ${SHORT_WORDS} words`) : null,
        offering: offerings.get(campaigns.get(sequence.campaignId)!.offeringId)?.name ?? null,
        role: personas.get(contact.personaId ?? "")?.kind || null,
      },
    };
  });
}

export function tally(rows: Attempt[]): Tally {
  return { contacted: rows.length, replied: rows.filter((r) => r.replied).length, positive: rows.filter((r) => r.positive).length };
}

/** People are in the month of their first message, so each person is counted one time. */
export function byMonth(rows: Attempt[]): Month[] {
  const [year, month] = today().split("-").map(Number) as [number, number];
  return Array.from({ length: MONTHS }, (_, i) => {
    const key = new Date(Date.UTC(year, month - MONTHS + i, 1)).toISOString().slice(0, 7);
    return { month: key, ...tally(rows.filter((r) => r.startedOn.startsWith(key))) };
  });
}

function options(rows: Attempt[], topic: Topic): Option[] {
  return [...Map.groupBy(rows.filter((r) => r.traits[topic]), (r) => r.traits[topic]!)]
    .map(([label, members]) => {
      const all = tally(members);
      return { label, ...all, months: byMonth(members), range: all.contacted >= MIN_GROUP ? likelyRange(all.positive, all.contacted) : null };
    })
    .sort((a, b) => Number(b.range !== null) - Number(a.range !== null) || b.positive / b.contacted - a.positive / a.contacted);
}

/** Compares inside each industry first. A mix of industries can hide a pattern or make a false one. */
export function comparisons(all: Attempt[], industries: T.Industry[]): Comparison[] {
  return (Object.keys(TOPICS) as Topic[]).map((key) => ({
    ...TOPICS[key],
    industries: industries
      .map(({ id, name }) => {
        const found = options(all.filter((r) => r.company.industryId === id), key);
        return { id, name, options: found, finding: compare(TOPICS[key].topic, found) };
      })
      .filter((i) => i.options.length > 0),
  }));
}

export function lessons(compared: Comparison[], industries: T.Industry[], canUse: (industryId: string, topic: string, option: string) => boolean = () => true): Lesson[] {
  const found: Lesson[] = [];
  for (const { topic, industries: results } of compared) {
    const clear = Map.groupBy(results.filter((r) => r.finding.isClear), (r) => r.finding.best!);
    for (const [best, winners] of clear) {
      const ids = winners.map((w) => w.id);
      const count = (r: (typeof results)[number], label: string) => {
        const o = r.options.find((x) => x.label === label)!;
        return `${o.positive} of ${o.contacted}`;
      };
      const numbers = winners.map((w) => `${w.name}: ${count(w, best)}, against ${count(w, w.finding.worst!)} for "${w.finding.worst}".`).join(" ");
      const opposed = results.filter((r) => r.finding.isClear && r.finding.best !== best).map((r) => r.name);
      const same = results.filter((r) => !r.finding.isClear && r.options.filter((o) => o.range).length > 1).map((r) => r.name);
      const limits = [
        opposed.length > 0 && `The result is different in ${opposed.join(" and ")}.`,
        same.length > 0 && `There is no clear difference in ${same.join(" and ")}.`,
      ].filter(Boolean).join(" ");
      found.push({ kind: ids.length > 1 ? "shared" : "single", topic, industryIds: ids, text: `"${best}" got more positive replies. ${numbers}${limits && ` ${limits}`}` });
      const untested = industries.flatMap((industry) => {
        const here = results.find((r) => r.id === industry.id);
        const tried = here?.options.find((o) => o.label === best)?.contacted ?? 0;
        // Without two groups that are large enough, this industry has no answer of its own.
        return !here?.finding.isClear && tried < MIN_GROUP && canUse(industry.id, topic, best) ? [{ ...industry, tried }] : [];
      });
      const names = (list: typeof untested) => new Intl.ListFormat("en-US").format(list.map((i) => i.name));
      const [never, few] = [untested.filter((i) => i.tried === 0), untested.filter((i) => i.tried > 0)];
      if (untested.length > 0) {
        found.push({
          kind: "try", topic, industryIds: untested.map((i) => i.id),
          text: [
            `"${best}" worked in ${winners.map((w) => w.name).join(" and ")}.`,
            never.length > 0 && `You have not tried it in ${names(never)}.`,
            ...few.map((i) => `In ${i.name} you have tried it with ${i.tried} ${i.tried === 1 ? "person" : "people"}.`),
          ].filter(Boolean).join(" "),
        });
      }
    }
  }
  const order = { shared: 0, single: 1, try: 2 };
  return found.sort((a, b) => order[a.kind] - order[b.kind]);
}

/** Compares the best and worst groups. It reports a difference only if their likely ranges do not overlap. */
export function compare(topic: string, rows: ReportRow[]): Finding {
  const enough = rows.filter((r) => r.contacted >= MIN_GROUP).sort((a, b) => b.positive / b.contacted - a.positive / a.contacted);
  const [best, worst] = [enough[0], enough.at(-1)];
  if (!best || !worst || best === worst) {
    return { topic, isClear: false, text: `Not enough people to compare. At least two groups need ${MIN_GROUP} people each.` };
  }
  if (isHigher(best, worst)) {
    return { topic, isClear: true, best: best.label, worst: worst.label, text: `"${best.label}" got more positive replies than "${worst.label}". The difference is probably not chance, but something other than the ${topic} can be the cause.` };
  }
  return { topic, isClear: false, text: `No clear difference. "${best.label}" and "${worst.label}" are too close to separate.` };
}

export function lessonsFrom(store: Store, all = attempts(store).filter((r) => r.isSettled)): { compared: Comparison[]; found: Lesson[] } {
  const industries = store.all("industries");
  const personas = store.all("personas");
  const offerings = store.all("offerings");
  const compared = comparisons(all, industries);
  /** An offering or a role can be tried in an industry only if the industry has it, and has a company. */
  const inUse = new Set(store.all("companies").map((c) => c.industryId));
  const canUse = (industryId: string, topic: string, option: string) => {
    if (!inUse.has(industryId)) return false;
    const roles = personas.filter((p) => p.industryId === industryId && !p.archived);
    if (topic === TOPICS.role.topic) return roles.some((p) => p.kind === option);
    if (topic === TOPICS.offering.topic) return offerings.some((o) => o.name === option && !o.archived && personasOf(o, roles, industries).length > 0);
    return true;
  };
  return { compared, found: lessons(compared, industries, canUse) };
}
