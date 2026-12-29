import type * as T from "../shared/types.ts";
import { type Day, daysBetween } from "../shared/dates.ts";

const INFLUENCE: Record<T.BuyingRole, number> = { decides: 1, influences: 0.7, "can block": 0.5, uses: 0.35 };
const RELATIONSHIP: Record<T.Relationship, number> = {
  "past client": 1,
  "prior contact": 0.8,
  "shared connection": 0.5,
  none: 0,
};

export interface RankInput {
  contact: T.Contact;
  persona: T.Persona | null;
  match: T.Match | null;
  signal: T.Signal | null;
  weights: T.Weights;
  today: Day;
}

/** The same inputs always give the same score. No model is used here. */
export function score(input: RankInput): { score: number; factors: T.Factor[] } {
  const { contact, persona, match, weights } = input;
  const factor = (key: keyof T.Weights, label: string, share: number, why: string): T.Factor => ({
    key,
    label,
    max: weights[key],
    points: Math.round(weights[key] * Math.min(1, Math.max(0, share))),
    why,
  });
  const reason = reasonToWrite(input);
  const factors = [
    match?.offeringId
      ? factor("fit", "Offering fit", match.fit / 5, match.madeBy === "you" ? "The role fits. No research on this company supports it yet" : `Rated ${match.fit} of 5 from ${count(match.evidence.length, "quoted passage")}`)
      : factor("fit", "Offering fit", 0, "No offering matched to this role"),
    factor("reason", "Reason to write now", reason.share, reason.why),
    persona
      ? factor("influence", "Influence", INFLUENCE[persona.buyingRole], `${persona.name}: ${persona.buyingRole}`)
      : factor("influence", "Influence", 0, "Title not linked to a persona"),
    factor("relationship", "Relationship", RELATIONSHIP[contact.relationship], sentence(contact.relationship === "none" ? "no known relationship" : contact.relationship)),
    reachability(contact, factor),
  ];
  return { score: factors.reduce((sum, f) => sum + f.points, 0), factors };
}

function reasonToWrite({ signal, persona, today }: RankInput): { share: number; why: string } {
  if (!signal) return { share: 0, why: "No recent event linked to this match" };
  const life = daysBetween(signal.happenedOn, signal.expiresOn);
  const left = daysBetween(today, signal.expiresOn);
  if (left <= 0) return { share: 0, why: `"${signal.title}" is too old to mention` };
  // A new event scores full points. The value falls to half at the expiry date, then to zero.
  const freshness = 0.5 + 0.5 * Math.min(1, left / Math.max(1, life));
  const affectsRole = persona !== null && signal.personaIds.includes(persona.id);
  return {
    share: affectsRole ? freshness : freshness / 2,
    why: `${signal.title}${affectsRole ? "" : " (does not directly affect this role)"}`,
  };
}

function reachability(
  contact: T.Contact,
  factor: (key: "reachability", label: string, share: number, why: string) => T.Factor,
): T.Factor {
  const label = "Reachability";
  if (contact.email && contact.emailVerified) return factor("reachability", label, 1, "Verified email");
  if (contact.email) return factor("reachability", label, 0.6, "Email not verified");
  if (contact.linkedin) return factor("reachability", label, 0.4, "LinkedIn profile only");
  return factor("reachability", label, 0, "No email or profile");
}

export interface HoldInput {
  contact: T.Contact;
  match: T.Match | null;
  hasOpenSequence: boolean;
  openAtCompany: number;
  /** Why an earlier contact with this person makes a new sequence wrong now. */
  history: string | null;
  settings: Pick<T.Settings, "quietDays" | "peoplePerCompany">;
  today: Day;
}

/** Returns why a person must not be contacted now, or null. */
export function holdReason(input: HoldInput): string | null {
  const { contact, match, settings, today } = input;
  if (contact.optedOut) return "Opted out";
  if (input.hasOpenSequence) return "Already in a sequence";
  if (input.history) return input.history;
  if (contact.lastContactedOn && daysBetween(contact.lastContactedOn, today) < settings.quietDays) {
    return `Contacted in the last ${settings.quietDays} days`;
  }
  if (!contact.personaId) return "Title not linked to a persona";
  if (!match?.offeringId) return "No good match for this role";
  if (match.status === "rejected") return "You rejected this offering for this role";
  if (match.status !== "accepted") return "Match not accepted yet";
  if (input.openAtCompany >= settings.peoplePerCompany) {
    return `${count(input.openAtCompany, "person", "people")} at this company already in a sequence`;
  }
  return null;
}

export const LATER_DAYS = 90;

/** Reads the latest answer. If there was no answer, the same match is not a new reason to write. */
export function historyHold(input: { contact: T.Contact; outcomes: T.Outcome[]; matchWasUsed: boolean; hasNewReason: boolean; today: Day }): string | null {
  const last = input.outcomes.at(-1);
  switch (last?.kind) {
    case "not interested":
      return "Said they are not interested";
    case "wrong person":
      return "Said that someone else owns this";
    case "interested":
    case "meeting":
    case "opportunity":
      return "Already in a conversation with you";
    case "later":
      return daysBetween(last.happenedOn, input.today) < LATER_DAYS ? "Asked you to wait" : null;
    case "bounce":
      if (!input.contact.emailVerified) return "Email address did not work";
  }
  return input.matchWasUsed && !input.hasNewReason ? "No new reason since the last sequence" : null;
}

/** Finds the persona whose listed title agrees best with a contact's title. */
export function personaForTitle(title: string, personas: T.Persona[]): T.Persona | null {
  const words = titleWords(title);
  let best: { persona: T.Persona; size: number } | null = null;
  for (const persona of personas) {
    for (const known of persona.titles) {
      const needed = titleWords(known);
      if (needed.every((w) => words.includes(w)) && needed.length > (best?.size ?? 0)) {
        best = { persona, size: needed.length };
      }
    }
  }
  return best?.persona ?? null;
}

/** Words that say how senior a person is and not what they do. */
const LEVELS = new Set(["chief", "vice", "president", "director", "head", "officer", "manager", "leader", "lead", "associate", "assistant", "deputy", "interim", "global", "regional", "national", "group", "corporate", "general", "principal", "s", "i", "ii", "iii"]);

/** A second try for a title that no persona lists. It compares the area of work, such as "nursing", and gives nothing if two personas are equally close. */
export function closePersona(title: string, personas: T.Persona[]): T.Persona | null {
  const area = (text: string) => new Set(titleWords(text).filter((w) => !LEVELS.has(w)));
  const wanted = area(title);
  const sizes = personas.map((persona) => {
    const known = area([persona.name, ...persona.titles].join(" "));
    return { persona, size: [...wanted].filter((w) => known.has(w)).length };
  }).sort((a, b) => b.size - a.size);
  const [first, second] = sizes;
  return first && first.size > 0 && first.size > (second?.size ?? 0) ? first.persona : null;
}

const SHORT_FORMS: Record<string, string> = {
  vp: "vice president", svp: "senior vice president", evp: "executive vice president",
  cno: "chief nursing officer", cio: "chief information officer", cfo: "chief financial officer",
  coo: "chief operating officer", cto: "chief technology officer", cco: "chief customer officer",
  cmio: "chief medical information officer", dir: "director", ceo: "chief executive officer", ciso: "chief information security officer", hr: "human resources", it: "information technology", avp: "assistant vice president",
};
const FILLER = new Set(["of", "the", "and", "for", "senior", "executive", "sr"]);

function titleWords(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .split(/\s+/)
    .flatMap((w) => (SHORT_FORMS[w] ?? w).split(" "))
    .filter((w) => w && !FILLER.has(w));
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
