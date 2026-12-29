import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { leaves, tree, within } from "../shared/catalog.ts";
import type * as T from "../shared/types.ts";
import { today } from "../shared/dates.ts";
import { Refused, type Store } from "./db.ts";
import { Discovered, discoverRequest } from "./engine-claude.ts";
import type { DiscoverContext, Engine } from "./engine.ts";
import { personaForTitle } from "./rank.ts";
import { meaning, overlap, rarity } from "./similar.ts";

const PACKS = join(import.meta.dirname, "../../packs");
const COMMON_ROLES = "common-roles.yaml";
type Pack = Omit<T.Industry, "editedOn"> & { aliases: string[]; personas: (T.PersonaDraft & { id: string })[] };
const read = (path: string) => parse(readFileSync(join(PACKS, path), "utf8"));
const packsIn = (folder: string): Pack[] => readdirSync(join(PACKS, folder)).filter((f) => f.endsWith(".yaml") && f !== COMMON_ROLES).map((f) => read(join(folder, f))).filter((p) => p.personas);

const starters = packsIn("starters");
const aliases = new Map([...packsIn("."), ...starters].map((p) => [p.id, p.aliases]));
const commonRoles: T.PersonaDraft[] = read(`starters/${COMMON_ROLES}`).personas.map(({ id: _, ...role }: { id: string }) => role);

/** The industries that have a starter set and are not in the database yet. */
export const startersLeft = (store: Store) => starters.filter((s) => !store.find("industries", s.id)).map(({ id, name, summary }) => ({ id, name, summary }));

/** Personas for one industry that are not in its first set. */
const moreRoles: Record<string, T.PersonaDraft[]> = read("starters/more-roles.yaml");

const plain = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9&]+/g, " ").trim()} `;
/** The length of the longest name that is in the text. A longer name says more, so "health insurance" wins over "insurance". */
const fit = (text: string, names: string[]) => Math.max(0, ...names.map(plain).filter((n) => plain(text).includes(n)).map((n) => n.length));

/** Finds the industry that a person describes in their own words, in the database first and then in the starter sets. */
export function findIndustry(store: Store, text: string): { id: string; isSaved: boolean } | null {
  const saved = store.all("industries").map((i) => ({ id: i.id, isSaved: true, size: fit(text, [i.name, i.name.replace(/s$/, ""), ...(aliases.get(i.id) ?? [])]) }));
  const ready = starters.filter((s) => !store.find("industries", s.id)).map((s) => ({ id: s.id, isSaved: false, size: fit(text, [s.name, ...s.aliases]) }));
  const best = [...saved, ...ready].sort((a, b) => b.size - a.size)[0];
  return best && best.size > 0 ? { id: best.id, isSaved: best.isSaved } : null;
}

/** Removes the start of a sentence such as "I focus on". What stays is the name of the industry. */
export function industryName(text: string): string {
  const name = text.trim()
    .replace(/^(?:(?:i|we)(?:'m| am| are)?\s+)?(?:(?:mostly|mainly|really)\s+)?(?:focus(?:ed|ing)? (?:on|in)|work(?:ing)? (?:with|in|on)|sell(?:ing)? (?:to|into)|serve|serving|in)\s+(?:the\s+)?/i, "")
    .replace(/\s+(?:space|industry|sector|market|field)\W*$/i, "").replace(/[.!?\s]+$/, "");
  return name.charAt(0).toUpperCase() + name.slice(1, 80);
}

export type Discovery = { industryId: string; from: "saved" | T.Origin } | { industryId: null; name: string };

/** The first roles in the file are in almost every company. The others are proposed later. */
const FIRST_ROLES = 7;
const MAX_MISSING = 6;

const surroundings = (store: Store): Pick<DiscoverContext, "industries" | "personas" | "settings"> => ({ industries: store.all("industries"), personas: store.all("personas", { archived: false }), settings: store.settings() });
const offersOf = (store: Store) => store.all("offerings", { archived: false }).map((o) => o.name).slice(0, 30).join("; ");

export interface MissingInput { industryId: string; examples: string; offer: string }
const missingContext = (store: Store, { industryId, examples, offer }: MissingInput): DiscoverContext => {
  const { name } = store.get("industries", industryId);
  return { ...surroundings(store), text: `Who are we missing in ${name}?`, name, want: "missing", examples, offer: offer || offersOf(store) };
};

/** Leaves out a persona if its main titles already belong to one that is here. */
function notCovered<P extends T.PersonaDraft>(store: Store, industryId: string, drafts: P[]): P[] {
  const here = store.all("personas", { industryId });
  return drafts.filter((d) => !here.some((p) => p.name.toLowerCase() === d.name.toLowerCase()) && d.titles.filter((t) => personaForTitle(t, here)).length < Math.max(1, d.titles.length / 2));
}

/** The personas that this app can propose without Claude. The ones for this industry come before the general ones. */
function candidates(store: Store, industryId: string): T.Candidate[] {
  const own = notCovered(store, industryId, moreRoles[industryId] ?? []).map((r) => ({ ...r, origin: "starter" as const }));
  const general = notCovered(store, industryId, commonRoles).filter((r) => !own.some((o) => o.kind === r.kind && o.titles.some((t) => r.titles.includes(t))));
  return [...own, ...general.map((r) => ({ ...r, origin: "common" as const }))];
}

/** Finds a persona to add for a title that no persona has. */
export function candidateFor(store: Store, industryId: string, title: string): T.Candidate | null {
  const possible = candidates(store, industryId);
  const found = personaForTitle(title, possible.map((c, i) => ({ ...c, id: String(i) }) as unknown as T.Persona));
  return found ? possible[Number(found.id)]! : null;
}

/** Answers "who am I missing?". Without Claude it compares the list with the sets of roles in this app. */
export async function missing(store: Store, engine: Engine, input: MissingInput): Promise<T.Missing> {
  if (engine.name === "claude") {
    const { personas } = await engine.discover(missingContext(store, input));
    return { personas: notCovered(store, input.industryId, personas).map((p) => ({ ...p, origin: "claude" as const })) };
  }
  const textOf = (r: T.PersonaDraft) => [r.name, r.responsibilities, ...r.problems, ...r.opportunities].join(" ");
  const wanted = meaning(input.offer || offersOf(store));
  const all = candidates(store, input.industryId);
  const value = rarity([...all, ...commonRoles].map(textOf));
  const closest = (origin: T.Origin) => all.filter((r) => r.origin === origin).map((r) => ({ r, size: overlap(wanted, textOf(r), value) })).sort((a, b) => b.size - a.size).map((x) => x.r);
  return { personas: [...closest("starter"), ...closest("common").slice(0, MAX_MISSING)] };
}

/** The same question for a chat outside the app, for a person who has no key. */
export function chatPrompt(store: Store, input: MissingInput): string {
  const { system, input: facts } = discoverRequest(missingContext(store, input));
  const persona = { name: "", kind: "", buyingRole: "decides | influences | uses | can block", responsibilities: "", measures: [""], problems: [""], challenges: [""], opportunities: [""], titles: [""] };
  return `${system}\n\n${facts}\n\nAnswer only with JSON in this form, with no text before or after it:\n${JSON.stringify({ personas: [persona] }, null, 1)}`;
}

/** Reads the answer from that chat. The words around the JSON do not matter. */
export function readChat(store: Store, industryId: string, answer: string): T.Missing {
  let found: unknown;
  try {
    found = JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1));
  } catch {
    throw new Refused("The answer has no complete JSON. Copy the full answer, from the first { to the last }.");
  }
  const parsed = Discovered.pick({ personas: true }).safeParse(found);
  if (!parsed.success) throw new Refused(`The answer does not have the correct form: ${parsed.error.issues[0]?.path.join(".")}. Ask the chat to follow the form in the prompt.`);
  const personas = notCovered(store, industryId, parsed.data.personas.filter((p) => p.name.trim()));
  if (personas.length === 0) throw new Refused("Every persona in this answer is already in your list.");
  return { personas: personas.map((p) => ({ ...p, origin: "chat" as const })) };
}

/** Adds one persona that nobody has checked yet. */
export const addPersona = (store: Store, industryId: string, draft: T.PersonaDraft & { id?: string }, origin: T.Origin) =>
  store.insert("personas", { ...draft, industryId, origin, notes: "", reviewedOn: null, editedOn: null, archived: false });

/**
 * Turns "I focus on dentists" into an industry with its personas.
 * Without Claude and without a starter set, it asks first, and then uses the roles that most industries have.
 */
export async function discover(store: Store, engine: Engine, text: string, useCommonRoles: boolean): Promise<Discovery> {
  const found = findIndustry(store, text);
  if (found?.isSaved) {
    const inside = within(store.all("industries"), found.id);
    if (inside.size > 1 || store.all("personas", { industryId: found.id, archived: false }).length > 0) return { industryId: found.id, from: "saved" };
  }
  if (found && !found.isSaved) {
    addStarter(store, found.id);
    return { industryId: found.id, from: "starter" };
  }
  const name = found ? store.get("industries", found.id).name : industryName(text);
  if (!name) throw new Refused("Write the name of an industry.");
  if (engine.name === "claude") {
    const { industry, personas } = await engine.discover({ ...surroundings(store), text, name, want: "all", examples: "", offer: offersOf(store) });
    const parentId = store.find("industries", industry.parentId ?? "")?.id ?? null;
    return store.transaction(() => {
      const id = found?.id ?? store.insert("industries", { ...industry, name: industry.name.trim() || name, parentId: canHold(store, parentId) ? parentId : null, vocabulary: [], events: [], editedOn: today() }).id;
      for (const p of personas) addPersona(store, id, p, "claude");
      return { industryId: id, from: "claude" as const };
    });
  }
  if (!useCommonRoles) return { industryId: null, name };
  return store.transaction(() => {
    const id = found?.id ?? store.insert("industries", { name, parentId: null, summary: "", pressures: [], departments: [], topics: [], vocabulary: [], events: [], editedOn: today() }).id;
    for (const role of commonRoles.slice(0, FIRST_ROLES)) addPersona(store, id, role, "common");
    return { industryId: id, from: "common" as const };
  });
}

/** An industry with companies or personas of its own cannot become a wider one, because its companies would have no clear personas. */
const canHold = (store: Store, id: string | null) => id !== null && store.all("companies", { industryId: id }).length === 0 && store.all("personas", { industryId: id }).length === 0;

function addStarter(store: Store, id: string): void {
  const { aliases: _, personas, parentId, ...industry } = starters.find((s) => s.id === id)!;
  store.transaction(() => {
    store.insert("industries", { ...industry, parentId: parentId && store.find("industries", parentId) ? parentId : null, editedOn: null });
    for (const p of personas) addPersona(store, id, p, "starter");
  });
}

/** Makes a persona from a name alone. It starts from what is true for this role in most industries, if the role is a common one. */
export async function quickPersona(store: Store, engine: Engine, industryId: string, name: string): Promise<T.Persona> {
  const industry = store.get("industries", industryId);
  const here = store.all("personas", { industryId, archived: false });
  if (here.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new Refused(`${name} is already a persona in ${industry.name}.`);
  if (engine.name === "claude") {
    const { personas } = await engine.discover({ ...surroundings(store), text: name, name: industry.name, want: { only: name }, examples: "", offer: offersOf(store) });
    if (!personas[0]) throw new Refused("Claude did not return a persona. Try again.");
    return addPersona(store, industryId, personas[0], "claude");
  }
  const role = personaForTitle(name, commonRoles.map((r) => ({ ...r, id: r.name }) as T.Persona));
  const draft = commonRoles.find((r) => r.name === role?.name);
  const title = name.toLowerCase();
  return addPersona(store, industryId, draft
    ? { ...draft, name, titles: [...new Set([title, ...draft.titles])] }
    : { name, kind: personaForTitle(name, store.all("personas"))?.kind ?? "", buyingRole: "influences", responsibilities: "", measures: [], problems: [], challenges: [], opportunities: [], titles: [title] }, draft ? "common" : "you");
}

/** Industries in the order of the tree that can hold a company. */
export const forCompanies = (store: Store) => leaves(tree(store.all("industries")).map((t) => t.industry));
