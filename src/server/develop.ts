import { randomUUID } from "node:crypto";
import { FIELDS } from "../shared/fields.ts";
import type * as T from "../shared/types.ts";
import { pathTo, personasOf, within } from "../shared/catalog.ts";
import { today } from "../shared/dates.ts";
import { Refused, type Store } from "./db.ts";
import type { DevelopContext, Engine, NewSuggestion } from "./engine.ts";

const TABLE = { industry: "industries", persona: "personas", offering: "offerings" } as const;
const MAX_STATEMENTS = 60;
const MAX_TURNS = 20;

export const talksAbout = (store: Store, subject: T.Subject, subjectId: string) => store.all("talks", { subject, subjectId });

export function developContext(store: Store, subject: T.Subject, subjectId: string): DevelopContext {
  const record = store.get(TABLE[subject], subjectId);
  const industries = store.all("industries");
  const personas = store.all("personas").filter((p) => !p.archived);
  const offerings = store.all("offerings").filter((o) => !o.archived);
  const chosen = subject === "offering" ? personasOf(record as T.Offering, personas, industries) : [];
  // An offering can be for many industries. The documents of all of them are useful.
  const ids = subject === "persona" ? [(record as T.Persona).industryId] : subject === "industry" ? [subjectId] : [...new Set(chosen.map((p) => p.industryId))];
  const scope = new Set(ids.flatMap((id) => [...within(industries, id)]));
  const companies = new Map(store.all("companies").filter((c) => scope.has(c.industryId)).map((c) => [c.id, c.name]));
  return {
    subject,
    record,
    path: ids.map((id) => pathTo(industries, id).map((i) => i.name).join(", ")),
    chosen,
    personas,
    industryNames: new Map(industries.map((i) => [i.id, i.name])),
    offerings: offerings.map((o) => ({ ...o, personaIds: personasOf(o, personas, industries).map((p) => p.id) })),
    statements: store.all("statements").filter((s) => companies.has(s.companyId)).slice(-MAX_STATEMENTS).map((s) => ({ company: companies.get(s.companyId)!, text: s.text })),
    talks: talksAbout(store, subject, subjectId).slice(-MAX_TURNS),
    settings: store.settings(),
  };
}

/** Adds the person's words to the conversation, then the answer with its suggestions. Nothing changes until the person accepts. */
export async function talk(store: Store, engine: Engine, subject: T.Subject, subjectId: string, text: string): Promise<T.Talk[]> {
  const context = developContext(store, subject, subjectId);
  const mine: T.Talk = { id: randomUUID(), subject, subjectId, author: "you", text, asks: null, suggestions: [], createdAt: new Date().toISOString() };
  const answer = await engine.develop({ ...context, talks: text ? [...context.talks, mine] : context.talks });
  const suggestions = answer.suggestions
    .filter((s) => isPossible(context, s))
    .map((s) => ({ ...s, change: withOldText(context, s.change) }))
    .map((s): T.Suggestion => ({ ...s, id: randomUUID(), status: "open" }));
  store.transaction(() => {
    // If the engine fails, the question is not saved, so the person can send it again.
    if (text) store.insert("talks", mine);
    store.insert("talks", { subject, subjectId, author: engine.name === "claude" ? "claude" : "questions", text: answer.text, asks: answer.asks, suggestions, createdAt: new Date().toISOString() });
  });
  return talksAbout(store, subject, subjectId);
}

/** Shows the text that a change to a text field replaces, so that nobody loses it without seeing it. */
function withOldText({ record }: DevelopContext, change: T.Change): T.Change {
  if (change.kind !== "edit") return change;
  const now = record[change.field as keyof typeof record] as unknown;
  return typeof now === "string" ? { ...change, before: now } : change;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function isPossible({ subject, record }: DevelopContext, { change, basis }: NewSuggestion): boolean {
  if (change.kind === "persona" || change.kind === "industry") return subject === "industry" && change.draft.name.trim() !== "";
  if (change.kind === "offering") return subject !== "offering" && change.draft.name.trim() !== "";
  const field = FIELDS[subject].find((f) => f.key === change.field);
  const now = record[change.field as keyof typeof record] as unknown;
  if (!field || (field.yoursOnly && basis !== "you")) return false;
  if (!Array.isArray(now)) return change.action === "replace" && change.after.trim() !== "" && !same(change.after, String(now));
  if (change.action !== "remove" && (change.after.trim() === "" || now.some((x) => same(x, change.after)))) return false;
  return change.action === "add" || now.includes(change.before);
}

/** Records the decision, and makes the change if the person accepted it. `after` is the person's own wording. */
export function decide(store: Store, talkId: string, suggestionId: string, accept: boolean, after?: string): T.Talk {
  const saved = store.get("talks", talkId);
  const suggestion = saved.suggestions.find((s) => s.id === suggestionId);
  if (!suggestion) throw new Refused("This suggestion is not in the conversation.");
  if (suggestion.status !== "open") throw new Refused(`This suggestion is already ${suggestion.status}.`);
  const change = suggestion.change.kind === "edit" && after?.trim() ? { ...suggestion.change, after: after.trim() } : suggestion.change;
  return store.transaction(() => {
    if (accept) apply(store, saved, change);
    return store.update("talks", talkId, {
      suggestions: saved.suggestions.map((s) => (s.id === suggestionId ? { ...s, change, status: accept ? "accepted" : "dismissed" } : s)),
    });
  });
}

function apply(store: Store, { subject, subjectId, author }: T.Talk, change: T.Change): void {
  if (change.kind === "persona") {
    store.insert("personas", { ...change.draft, industryId: subjectId, notes: "", origin: author === "claude" ? "claude" : "you", reviewedOn: today(), editedOn: today(), archived: false });
  } else if (change.kind === "industry") {
    store.insert("industries", { ...change.draft, parentId: subjectId, vocabulary: [], events: [], editedOn: today() });
  } else if (change.kind === "offering") {
    const persona = subject === "persona" ? store.get("personas", subjectId) : null;
    store.insert("offerings", {
      ...change.draft, practiceId: null, proof: [], archived: false,
      industryIds: [persona?.industryId ?? subjectId], personaIds: persona ? [persona.id] : [], kinds: persona ? [] : change.draft.kinds,
    });
  } else {
    const record = store.get(TABLE[subject], subjectId);
    const now = record[change.field as keyof typeof record] as unknown;
    const next = Array.isArray(now) ? changeList(now, change) : change.after;
    store.update(TABLE[subject], subjectId, { [change.field]: next, ...(subject === "offering" ? {} : { editedOn: today() }) });
  }
}

function changeList(now: string[], { action, before, after }: Extract<T.Change, { kind: "edit" }>): string[] {
  if (action === "add") return now.some((x) => same(x, after)) ? now : [...now, after];
  if (!now.includes(before)) throw new Refused("This line changed after the suggestion was made. Ask again, or change it by hand.");
  return action === "remove" ? now.filter((x) => x !== before) : now.map((x) => (x === before ? after : x));
}
