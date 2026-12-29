import { createHash } from "node:crypto";
import type * as T from "../shared/types.ts";
import { normalise, quoteIsIn } from "./evidence.ts";

export interface CheckInput {
  message: Pick<T.Message, "channel" | "subject" | "body" | "claims">;
  passages: Map<string, Pick<T.Passage, "text">>;
  offerings: Map<string, Pick<T.Offering, "proof">>;
  /** The bodies of other messages at the same step of the campaign. */
  others: string[];
  /** The name of the reader's company. A digit in it, as in "3M", is not a claim. */
  company?: string;
}

const GENERIC = [
  "hope this finds you well", "hope you're doing well", "hope you are doing well", "reaching out", "touch base", "circle back",
  "circling back", "following up", "just checking in", "did you see my", "bumping this", "quick question", "pick your brain",
  "synergy", "game-changer", "game changer", "leverage", "cutting-edge", "best-in-class", "world-class", "unlock", "i came across",
  "impressed by", "in today's", "fast-paced",
];

const MAX_WORDS: Record<T.Channel, number> = { email: 140, linkedin_invite: 60, linkedin: 100, linkedin_post: 220, phone: 160, other: 200 };
const LINKEDIN_NOTE_CHARACTERS = 300;

export function checkMessage({ message, passages, offerings, others, company }: CheckInput): T.Check[] {
  const checks: T.Check[] = [];
  const add = (level: T.Check["level"], rule: string, detail: string) => checks.push({ level, rule, detail });
  const text = `${message.subject}\n${message.body}`;

  const supported = message.claims.filter((claim) => {
    const { support } = claim;
    const valid =
      support.kind === "passage"
        ? quoteIsIn(passages.get(support.passageId)?.text ?? "", support.quote)
        : (offerings.get(support.offeringId)?.proof ?? []).some((p) => quoteIsIn(p, support.quote));
    if (!valid) add("block", "Source not found", `The quote for "${claim.text}" is not in the saved source.`);
    return valid;
  });

  const known = supported.map((c) => c.support.quote).join(" ");
  // The reader never sees the instructions for a task such as a letter.
  for (const number of message.channel === "other" ? [] : new Set(numbersIn(company ? text.replaceAll(company, "") : text))) {
    if (!numbersIn(known).includes(number)) {
      add("block", "Number without a source", `"${number}" is not in any quote linked to this message.`);
    }
  }

  if (!message.body.trim()) add("block", "Empty message", "Write the message before you approve it.");
  if (message.channel === "email" && !message.subject.trim()) add("block", "No subject", "An email needs a subject.");
  if (/\[[^\]]+\]|\{[^}]*\}|\bTODO\b/i.test(text)) add("block", "Unfinished text", "A placeholder is still in the message.");

  // The text of a public document can try to put a link in a draft.
  for (const [link] of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"]+/gi)) add("warn", "Link", `Make sure that you know where this goes: ${link}`);

  const lower = normalise(text).toLowerCase();
  for (const phrase of GENERIC) if (lower.includes(phrase)) add("warn", "Common phrase", `"${phrase}" appears in many cold messages.`);

  const words = message.body.split(/\s+/).filter(Boolean).length;
  if (words > MAX_WORDS[message.channel]) add("warn", "Long", `${words} words. The guide for this channel is ${MAX_WORDS[message.channel]}.`);
  if (message.channel === "linkedin_invite" && message.body.length > LINKEDIN_NOTE_CHARACTERS) {
    add("warn", "Too long for a connection note", `${message.body.length} characters. LinkedIn may limit a note to ${LINKEDIN_NOTE_CHARACTERS} or fewer.`);
  }
  if (others.some((other) => similarity(message.body, other) > 0.7)) {
    add("warn", "Almost the same as another message", "Someone else in this campaign has nearly the same text at this step.");
  }
  return checks;
}

/** Finds written digits. A length of time in minutes is allowed, because it describes a meeting request. */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)]
    .filter((m) => !/^\s*-?\s*min(ute)?s?\b/.test(text.slice(m.index + m[0].length)))
    .map((m) => m[0].replace(/,/g, ""));
}

/** The share of three-word groups that two texts have in common, from 0 to 1. */
export function similarity(a: string, b: string): number {
  const groups = (text: string) => {
    const words = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
    return new Set(words.slice(2).map((_, i) => words.slice(i, i + 3).join(" ")));
  };
  const [left, right] = [groups(a), groups(b)];
  if (!left.size || !right.size) return 0;
  const shared = [...left].filter((g) => right.has(g)).length;
  return shared / (left.size + right.size - shared);
}

/** The full text that the reader receives. Each email includes the postal address and a way to opt out. */
export function finalText(message: Pick<T.Message, "channel" | "body">, settings: T.Settings): string {
  if (message.channel !== "email") return message.body.trim();
  const from = [settings.senderFirm, settings.postalAddress].filter(Boolean).join(", ");
  return `${message.body.trim()}\n\n--\n${from}\nIf you do not want more email from me, reply "no thanks" and I will stop.`;
}

/** Approval applies to this exact text and this exact recipient. A change to either one gives a different hash. */
export function approvalHash(message: Pick<T.Message, "channel" | "subject" | "body">, recipient: string, settings: T.Settings): string {
  return createHash("sha256")
    .update(JSON.stringify([message.channel, recipient, message.subject, finalText(message, settings)]))
    .digest("hex");
}
