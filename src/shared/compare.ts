/** Counts of people: how many were contacted, and how many answered. */
export interface Tally {
  contacted: number;
  replied: number;
  positive: number;
}

/** With fewer people than this, one more reply changes the result too much. */
export const MIN_GROUP = 20;

/** The Wilson 95% interval for a rate. It stays correct when the counts are small. */
export function likelyRange(hits: number, total: number): [low: number, high: number] {
  const z = 1.96;
  const rate = hits / total;
  const center = rate + z ** 2 / (2 * total);
  const spread = z * Math.sqrt((rate * (1 - rate)) / total + z ** 2 / (4 * total ** 2));
  return [(center - spread) / (1 + z ** 2 / total), (center + spread) / (1 + z ** 2 / total)];
}

/** True only if the likely ranges do not overlap. */
export const isHigher = (a: Tally, b: Tally) => likelyRange(a.positive, a.contacted)[0] > likelyRange(b.positive, b.contacted)[1];

export type Change = "up" | "down" | "none" | "unknown";

export function changeBetween(earlier: Tally, recent: Tally): Change {
  if (earlier.contacted < MIN_GROUP || recent.contacted < MIN_GROUP) return "unknown";
  if (isHigher(recent, earlier)) return "up";
  return isHigher(earlier, recent) ? "down" : "none";
}

export const sum = (rows: Tally[]): Tally =>
  rows.reduce((a, b) => ({ contacted: a.contacted + b.contacted, replied: a.replied + b.replied, positive: a.positive + b.positive }), { contacted: 0, replied: 0, positive: 0 });
