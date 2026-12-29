import Papa from "papaparse";
import { tidyPlace } from "../shared/places.ts";
import type * as T from "../shared/types.ts";
import { today } from "../shared/dates.ts";
import { Refused, type Store } from "./db.ts";
import { candidateFor, findIndustry, forCompanies } from "./discover.ts";
import type { Engine } from "./engine.ts";
import { closePersona, personaForTitle } from "./rank.ts";
import type { Workflow } from "./workflow.ts";

const COLUMNS: Record<string, string[]> = {
  name: ["name", "full name", "contact name"],
  first: ["first name", "first", "firstname"],
  last: ["last name", "last", "lastname", "surname"],
  title: ["title", "job title", "position"],
  company: ["company", "company name", "account", "account name", "organization"],
  industry: ["industry", "company industry"],
  email: ["email", "email address", "work email", "e-mail"],
  linkedin: ["linkedin", "linkedin url", "url", "profile url", "person linkedin url"],
  location: ["location", "person location", "contact location"],
  city: ["city", "person city", "contact city"],
  state: ["state", "state/region", "person state", "contact state"],
  optedOut: ["opted out", "opt out", "do not contact", "unsubscribed"],
};
const YES = new Set(["yes", "y", "true", "1", "x"]);

type Skipped = { row: number; reason: string };
type Read = Omit<T.ImportRow, "personaId" | "how"> & { industry: string };

/** Reads the rows that are complete, and gives a reason for each row that it leaves out. It saves nothing. */
function readRows(store: Store, csv: string, companyId?: string): { rows: Read[]; skipped: Skipped[] } {
  const { data, meta } = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, "").trim(), { header: true, skipEmptyLines: true });
  const headers = new Map((meta.fields ?? []).map((f) => [f.trim().toLowerCase(), f]));
  const column = (key: string) => COLUMNS[key]?.map((n) => headers.get(n)).find(Boolean);
  if (!column("title") || !(column("name") || column("first"))) throw new Refused("The file needs a name column and a title column.");
  if (!companyId && !column("company")) throw new Refused("The file needs a company column.");

  const companies = new Map(store.all("companies").map((c) => [c.name.toLowerCase(), c]));
  const own = companyId ? store.get("companies", companyId) : null;
  const rows: Read[] = [];
  const skipped: Skipped[] = [];
  data.forEach((line, i) => {
    const row = i + 2;
    const cell = (key: string) => (line[column(key) ?? ""] ?? "").trim();
    const skip = (reason: string) => skipped.push({ row, reason });
    const name = cell("name") || [cell("first"), cell("last")].filter(Boolean).join(" ");
    if (!name || !cell("title")) return skip("No name or no title");
    const company = own ?? companies.get(cell("company").toLowerCase());
    if (!company && !cell("company")) return skip("No company");
    const email = cell("email").toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return skip(`"${email}" is not an email address`);
    rows.push({
      row, name, title: cell("title"), company: company?.name ?? cell("company"), companyId: company?.id ?? null, email,
      linkedin: /^https:\/\//i.test(cell("linkedin")) ? cell("linkedin") : "",
      location: tidyPlace(cell("location") || [cell("city"), cell("state")].filter(Boolean).join(", ")),
      optedOut: YES.has(cell("optedOut").toLowerCase()), industry: cell("industry"),
    });
  });
  return { rows, skipped };
}

/** Proposes a persona for each person, and an industry for each company that is not in the list yet. */
export async function previewImport(store: Store, engine: Engine, csv: string, { companyId, industryId }: { companyId?: string; industryId?: string }): Promise<T.ImportPreview> {
  const { rows: all, skipped } = readRows(store, csv, companyId);
  const contacts = store.all("contacts");
  const seen = new Set<string>();
  const rows = all.filter((r) => {
    const keys = [`${r.company}/${r.name}`.toLowerCase(), ...(r.email ? [`${r.company}/${r.email}`.toLowerCase()] : [])];
    const isTwin = keys.some((k) => seen.has(k)) || contacts.some((c) => c.companyId === r.companyId && (c.name.toLowerCase() === r.name.toLowerCase() || (r.email && c.email === r.email)));
    keys.forEach((k) => seen.add(k));
    if (isTwin) skipped.push({ row: r.row, reason: `${r.name} is already in the list for ${r.company}` });
    return !isTwin;
  });

  const possible = forCompanies(store);
  const canHold = (id: string | undefined) => possible.find((i) => i.id === id)?.id ?? null;
  const newCompanies = [...Map.groupBy(rows.filter((r) => !r.companyId), (r) => r.company.toLowerCase()).values()].map((group) => {
    const named = findIndustry(store, group[0]!.industry);
    return { name: group[0]!.company, people: group.length, industryId: canHold(named?.isSaved ? named.id : undefined) ?? canHold(industryId) };
  });

  const saved = new Map(store.all("companies").map((c) => [c.id, c.industryId]));
  const fresh = new Map(newCompanies.map((c) => [c.name.toLowerCase(), c.industryId]));
  const industryOf = (r: Read) => (r.companyId ? saved.get(r.companyId)! : fresh.get(r.company.toLowerCase())!);
  const personas = store.all("personas", { archived: false });
  const guess = await guessTitles(engine, personas, store.all("industries"), rows.map((r) => ({ title: r.title, industryId: industryOf(r) })));
  return {
    rows: rows.map((r) => {
      const { industry: _, ...row } = r;
      const industry = industryOf(r);
      return { ...row, ...withSuggestion(store, r.title, industry, guess(r.title, industry)) };
    }),
    newCompanies,
    skipped: skipped.sort((a, b) => a.row - b.row),
    matches: store.all("matches").filter((m) => m.offeringId && m.status !== "rejected" && rows.some((r) => r.companyId === m.companyId))
      .map(({ companyId: company, personaId, offeringId, problem, fit, status }) => ({ companyId: company, personaId, offeringId: offeringId!, problem, fit, status })),
    researched: [...new Set(store.all("statements").map((s) => s.companyId))].filter((c) => rows.some((r) => r.companyId === c)),
  };
}

/** Looks at the titles again after the person changes the industry of a company. */
export async function matchTitles(store: Store, engine: Engine, titles: string[], industryId: string): Promise<(Guess & { title: string })[]> {
  const guess = await guessTitles(engine, store.all("personas", { archived: false }), store.all("industries"), titles.map((title) => ({ title, industryId })));
  return titles.map((title) => ({ title, ...withSuggestion(store, title, industryId, guess(title, industryId)) }));
}

const withSuggestion = (store: Store, title: string, industryId: string | null, guess: Guess) => ({ ...guess, suggested: !guess.personaId && industryId ? candidateFor(store, industryId, title) : null });

type Guess = { personaId: string | null; how: T.ImportRow["how"] };

/** Looks for the title in the personas first. Only the titles that are left go to Claude. */
async function guessTitles(engine: Engine, personas: T.Persona[], industries: T.Industry[], people: { title: string; industryId: string | null }[]): Promise<(title: string, industryId: string | null) => Guess> {
  const key = (title: string, industryId: string | null) => `${industryId}/${title.toLowerCase()}`;
  const guesses = new Map<string, Guess>();
  const open: { title: string; industryId: string }[] = [];
  for (const { title, industryId } of people) {
    if (guesses.has(key(title, industryId))) continue;
    const here = personas.filter((p) => p.industryId === industryId);
    const exact = personaForTitle(title, here);
    const close = exact ? null : closePersona(title, here);
    guesses.set(key(title, industryId), exact ? { personaId: exact.id, how: "title" } : close ? { personaId: close.id, how: "close" } : { personaId: null, how: "none" });
    if (!exact && industryId && here.length > 0) open.push({ title, industryId });
  }
  if (engine.name === "claude" && open.length > 0) {
    for (const [industryId, group] of Map.groupBy(open, (o) => o.industryId)) {
      const here = personas.filter((p) => p.industryId === industryId);
      const answers = await engine.titles({ titles: group.map((g) => g.title), personas: here, industry: industries.find((i) => i.id === industryId)! });
      for (const { title, personaId } of answers) {
        if (guesses.has(key(title, industryId)) && (personaId === null || here.some((p) => p.id === personaId))) guesses.set(key(title, industryId), { personaId, how: personaId ? "claude" : "none" });
      }
    }
  }
  return (title, industryId) => guesses.get(key(title, industryId))!;
}

/** Saves the people that a person has checked, with their new companies. All of it is saved, or nothing. */
export function saveImport(workflow: Workflow, { rows, newCompanies, remember }: T.ImportInput): { added: number; companies: { id: string; name: string }[] } {
  const { store } = workflow;
  return store.transaction(() => {
    const ids = new Map(store.all("companies").map((c) => [c.name.toLowerCase(), c.id]));
    for (const c of newCompanies) {
      if (ids.has(c.name.toLowerCase())) continue;
      workflow.checkForCompany(c.industryId);
      ids.set(c.name.toLowerCase(), store.insert("companies", { name: c.name, industryId: c.industryId, domain: "", about: "", location: "", cik: "", isSample: false }).id);
    }
    const used = new Map<string, string>();
    for (const { row: _, how, company, companyId, personaId, ...person } of rows) {
      const id = companyId ?? ids.get(company.toLowerCase());
      if (!id) throw new Refused(`Choose an industry for ${company}.`);
      const { industryId, name } = store.get("companies", id);
      if (personaId && store.get("personas", personaId).industryId !== industryId) throw new Refused(`The persona for ${person.name} is not from the industry of ${name}.`);
      workflow.addContact({ ...person, companyId: id, personaId, origin: "CSV file" });
      used.set(id, name);
      if (remember && personaId && how !== "title") learnTitle(store, personaId, person.title);
    }
    return { added: rows.length, companies: [...used].map(([id, name]) => ({ id, name })).filter((c) => store.all("statements", { companyId: c.id }).length === 0) };
  });
}

/** The next file with this title then needs no correction. */
function learnTitle(store: Store, personaId: string, title: string): void {
  const persona = store.get("personas", personaId);
  if (personaForTitle(title, [persona])) return;
  store.update("personas", personaId, { titles: [...persona.titles, title.toLowerCase()], editedOn: today() });
}
