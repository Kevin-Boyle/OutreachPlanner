import type { Evidence, Passage } from "../shared/types.ts";

const TARGET_LENGTH = 700;

/** Makes text comparable: one kind of quote mark, one kind of dash, single spaces. */
export function normalise(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201b]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A quote is valid only if the exact words are in the passage. Case must also agree. */
export function quoteIsIn(text: string, quote: string): boolean {
  const wanted = normalise(quote);
  return wanted.length >= 12 && normalise(text).includes(wanted);
}

export function evidenceIsValid(evidence: Evidence, passages: Map<string, Pick<Passage, "text">>): boolean {
  const passage = passages.get(evidence.passageId);
  return passage !== undefined && quoteIsIn(passage.text, evidence.quote);
}

/** Splits a document into passages of whole paragraphs. A very long paragraph is split at sentence ends. */
export function toPassages(text: string): string[] {
  const paragraphs = text
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 0)
    .flatMap((p) => (p.length > TARGET_LENGTH * 2 ? splitSentences(p) : [p]));

  const passages: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    if (current && current.length + paragraph.length > TARGET_LENGTH) {
      passages.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  if (current) passages.push(current);
  return passages;
}

function splitSentences(paragraph: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (const sentence of sentences(paragraph)) {
    if (current && current.length + sentence.length > TARGET_LENGTH) {
      parts.push(current);
      current = "";
    }
    current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) parts.push(current);
  return parts;
}

export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
