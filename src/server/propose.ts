import type * as T from "../shared/types.ts";
import { within } from "../shared/catalog.ts";
import type { Store } from "./db.ts";
import type { Engine, ProposeContext } from "./engine.ts";
import { MAX_NEW_BUYERS } from "./engine.ts";
import { meaning, overlap, rarity } from "./similar.ts";

const MAX_NEEDS = 3;
const MAX_STATEMENTS = 60;
const NEED_WORDS = 2;

/** Drafts an offering from one sentence. It saves nothing. The person sees the draft and chooses. */
export async function propose(store: Store, engine: Engine, text: string, industryId?: string): Promise<T.Proposal> {
  const industries = store.all("industries");
  const scope = industryId ? within(industries, industryId) : null;
  const companies = new Map(store.all("companies").filter((c) => !scope || scope.has(c.industryId)).map((c) => [c.id, c]));
  const statements = store.all("statements").filter((s) => companies.has(s.companyId));
  const context: ProposeContext = {
    text,
    industries,
    personas: store.all("personas", { archived: false }).filter((p) => !scope || scope.has(p.industryId)),
    practices: store.all("practices"),
    partners: store.all("partners"),
    offerings: store.all("offerings", { archived: false }),
    statements: closest(statements, text).slice(0, MAX_STATEMENTS).map((s) => ({ company: companies.get(s.companyId)!.name, text: s.text })),
    settings: store.settings(),
  };
  const draft = await engine.propose(context);
  const known = <R extends { id: string }>(rows: R[], id: string | null) => rows.find((r) => r.id === id)?.id ?? null;
  const wanted = meaning(`${text} ${draft.problem}`);
  return {
    ...draft,
    practiceId: known(context.practices, draft.practiceId),
    partnerId: known(context.partners, draft.partnerId),
    buyers: draft.buyers.filter((b, i, all) => known(context.personas, b.personaId) && all.findIndex((x) => x.personaId === b.personaId) === i).slice(0, MAX_NEW_BUYERS),
    // The program finds these itself, so each one is a true statement from the research.
    needs: closest(statements, `${text} ${draft.problem}`)
      .filter((s) => [...meaning(s.text)].filter((w) => wanted.has(w)).length >= NEED_WORDS)
      .slice(0, MAX_NEEDS).map((s) => ({ companyId: s.companyId, company: companies.get(s.companyId)!.name, text: s.text })),
  };
}

function closest(statements: T.Statement[], text: string): T.Statement[] {
  const wanted = meaning(text);
  const value = rarity(statements.map((s) => s.text));
  return statements.map((s) => ({ s, size: overlap(wanted, s.text, value) })).sort((a, b) => b.size - a.size).map((x) => x.s);
}
