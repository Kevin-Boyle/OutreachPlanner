import type * as T from "./types.ts";

type Node = Pick<T.Industry, "id" | "name" | "parentId">;

/** From the top level down to this industry. */
export function pathTo<N extends Node>(industries: N[], id: string): N[] {
  const path: N[] = [];
  let next = industries.find((i) => i.id === id);
  while (next && !path.includes(next)) {
    path.unshift(next);
    const { parentId } = next;
    next = industries.find((i) => i.id === parentId);
  }
  return path;
}

/** This industry and all the industries below it. */
export function within(industries: Node[], id: string): Set<string> {
  return new Set(industries.filter((i) => pathTo(industries, i.id).some((p) => p.id === id)).map((i) => i.id));
}

/** All industries in the order of the tree, with the level of each one. */
export function tree<N extends Node>(industries: N[], parentId: string | null = null, level = 0): { industry: N; level: number }[] {
  return industries
    .filter((i) => i.parentId === parentId)
    .flatMap((industry) => [{ industry, level }, ...tree(industries, industry.id, level + 1)]);
}

/** The industries with nothing below them. A company belongs to one of these. */
export const leaves = <N extends Node>(industries: N[]): N[] =>
  tree(industries).map((t) => t.industry).filter((i) => !industries.some((x) => x.parentId === i.id));

/** True if the offering is for this industry, or for a wider one that contains it. */
export function isFor(offering: Pick<T.Offering, "industryIds">, industries: Node[], industryId: string): boolean {
  return offering.industryIds.length === 0 || pathTo(industries, industryId).some((i) => offering.industryIds.includes(i.id));
}

/** The personas that an offering is for: each one that a person chose, and each one of a chosen kind. */
export function personasOf(offering: Pick<T.Offering, "industryIds" | "personaIds" | "kinds">, personas: T.Persona[], industries: Node[]): T.Persona[] {
  return personas.filter((p) => !p.archived && (offering.personaIds.includes(p.id) || offering.kinds.includes(p.kind)) && isFor(offering, industries, p.industryId));
}

/** The kinds of role in use, in the order of the first persona that has each one. */
export const kindsIn = (personas: T.Persona[]): string[] => [...new Set(personas.filter((p) => !p.archived && p.kind).map((p) => p.kind))];
