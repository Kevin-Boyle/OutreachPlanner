const COMMON = new Set(
  ("a an and are as at be been because but by can cannot could do does for from get gets had has have help helps how i if in into is it its make makes many more most much need needs not of on one or our " +
    "people so some team teams than that the their them then there these they this time to too us use uses using want was we what when where which who why will with work works would you your each every other new between after before " +
    "company companies client clients customer customers offer service services product products solution better faster improve reduce less through across").split(" "),
);

/** Reduces a word to its stem, so that "schedules" and "scheduling" are the same. It is simple, and only for English. */
const stem = (word: string) => (word.length <= 4 ? word.replace(/s$/, "") : word.replace(/(?:ations?|ments?|ings?|ied|ies|ers?|ed|es|s|e|y)$/, ""));

/** The words of a text that carry meaning, as stems. */
export function meaning(text: string): Set<string> {
  const found = text.toLowerCase().match(/[a-z][a-z0-9&]*/g) ?? [];
  return new Set(found.filter((w) => !COMMON.has(w)).map(stem).filter((w) => w.length > 1));
}

/** Gives a rare word more value than one that is in most of the texts. */
export function rarity(texts: string[]): (word: string) => number {
  const counts = new Map<string, number>();
  for (const text of texts) for (const w of meaning(text)) counts.set(w, (counts.get(w) ?? 0) + 1);
  return (w) => (counts.has(w) ? Math.log(1 + texts.length / counts.get(w)!) : 0);
}

export const overlap = (wanted: Set<string>, text: string, value: (word: string) => number): number =>
  [...meaning(text)].reduce((sum, w) => sum + (wanted.has(w) ? value(w) : 0), 0);
