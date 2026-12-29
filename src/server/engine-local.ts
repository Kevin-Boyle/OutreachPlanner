import type * as T from "../shared/types.ts";
import { addDays, daysBetween, today } from "../shared/dates.ts";
import { FIELDS } from "../shared/fields.ts";
import { firstName } from "./names.ts";
import { personaForTitle } from "./rank.ts";
import type { ProposeContext, TitlesContext, CompanyContext, DevelopContext, DraftContext, Engine, MatchContext, NewMatch, NewSignal, NewStatement, NewStep, NewText, NewSuggestion, PostContext } from "./engine.ts";
import { Refused } from "./db.ts";
import { MAX_NEW_BUYERS } from "./engine.ts";
import { sentences } from "./evidence.ts";
import { meaning, overlap, rarity } from "./similar.ts";
import { pathTo } from "../shared/catalog.ts";

const MAX_STATEMENTS = 14;
const MAX_SIGNAL_AGE = 180;

/** True if the text contains the word or phrase at a word start, so "wait" also finds "waits". */
export function mentions(text: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Short all-capital terms such as "EHR" must match in capitals.
  const flags = /^[A-Z]{2,4}$/.test(phrase) ? "" : "i";
  return new RegExp(`\\b${escaped}`, flags).test(text);
}

const usable = (sentence: string) => sentence.length >= 25 && sentence.length <= 400;

/**
 * Works with no key and no network. It finds words. It does not understand them.
 * Its results are a first list for a person to check.
 */
export class LocalEngine implements Engine {
  readonly name = "local";

  async research({ industry, sources, passages }: CompanyContext) {
    const sourceOf = new Map(sources.map((s) => [s.id, s]));
    const statements: NewStatement[] = [];
    const signals: NewSignal[] = [];

    for (const passage of passages) {
      const source = sourceOf.get(passage.sourceId);
      if (!source) continue;
      for (const text of sentences(passage.text).filter(usable)) {
        const evidence = { passageId: passage.id, quote: text };
        const topic = industry.topics.find((t) => t.words.some((w) => mentions(text, w)));
        if (topic && statements.length < MAX_STATEMENTS) {
          statements.push({ topic: topic.name, text, status: source.kind === "news" ? "reported" : "stated", evidence });
        }
        // "Last year" shows that the event is older than the document.
        const event = /\blast year\b/i.test(text) ? undefined : industry.events.find((e) => e.words.some((w) => mentions(text, w)));
        const date = source.publishedOn;
        const alreadyFound = signals.some((s) => s.title.startsWith(event?.name ?? "") && s.happenedOn === date);
        if (event && date && !alreadyFound && daysBetween(date, today()) <= MAX_SIGNAL_AGE) {
          signals.push({
            title: `${event.name}: ${source.title}`,
            summary: text,
            happenedOn: date,
            expiresOn: addDays(date, event.lastsDays),
            departments: event.departments,
            personaIds: event.personaIds,
            evidence,
          });
        }
      }
    }
    return { statements, signals };
  }

  async match({ personas, offerings, passages, signals }: MatchContext): Promise<NewMatch[]> {
    const all = passages.flatMap((p) => sentences(p.text).filter(usable).map((text) => ({ passageId: p.id, text })));
    return personas.map((persona) => {
      const best = offerings
        .filter((o) => o.personaIds.includes(persona.id))
        .map((offering) => {
          const hits = all
            .map((s) => ({ ...s, words: offering.keywords.filter((k) => mentions(s.text, k)) }))
            .filter((s) => s.words.length > 0)
            .sort((a, b) => b.words.length - a.words.length);
          return { offering, hits, words: [...new Set(hits.flatMap((h) => h.words))] };
        })
        .sort((a, b) => b.words.length - a.words.length)[0];

      if (!best || best.words.length < 2) {
        return {
          personaId: persona.id,
          offeringId: null,
          problem: "",
          reason: "The documents do not contain at least two keywords from an offering for this role.",
          counter: "A keyword search can miss a need that is described in other words.",
          fit: 1,
          evidence: [],
          signalId: null,
          madeBy: "keywords" as const,
        };
      }
      const evidence = best.hits.slice(0, 2).map((h) => ({ passageId: h.passageId, quote: h.text }));
      return {
        personaId: persona.id,
        offeringId: best.offering.id,
        problem: best.offering.problem,
        reason: `The documents mention ${best.words.join(", ")}. ${persona.responsibilities}`,
        counter: `Check this first: ${best.offering.poorFit[0] ?? "the need is real"}.`,
        fit: Math.min(4, best.words.length),
        evidence,
        signalId: signals.find((s) => s.personaIds.includes(persona.id))?.id ?? null,
        madeBy: "keywords" as const,
      };
    });
  }

  async draft({ contact, company, offering, match, signal, passages, settings, touches, campaign, written }: DraftContext) {
    const first = firstName(contact.name);
    const sign = firstName(settings.senderName) || "[your name]";
    // The match quotes the problem. The signal can be about something wider, so it is the second choice.
    const evidence = match.evidence[0] ?? signal?.evidence;
    const source = passages.find((p) => p.id === evidence?.passageId)?.sourceTitle;
    const proof = offering.proof[0];
    const claims: T.Claim[] = [];
    if (evidence) claims.push({ text: `What ${company.name} published`, support: { kind: "passage", ...evidence } });
    if (proof) claims.push({ text: "Our earlier result", support: { kind: "proof", offeringId: offering.id, quote: proof } });

    const plan: T.Plan = {
      reason: signal?.title ?? (evidence ? "A need described in the company's own documents" : "Their role. There is no research on the company yet."),
      // The problem in the match can contain numbers that this short template cannot support with a quote.
      problem: offering.problem,
      offering: offering.name,
      proof: proof ?? "",
      ask: offering.question,
    };
    const question = offering.question || `Is this something that you work on at ${company.name}?`;
    const opening = evidence
      ? `I read this in "${source}": "${trimEnd(evidence.quote)}."\n\nWe work on a problem that often goes with this. ${plan.problem}`
      : `I work with people in roles like yours on one problem. ${plan.problem}`;
    const signs = offering.signs.filter((s) => !/\d/.test(s)).map((s) => `- ${s}`).join("\n");
    const email = (subject: string, ...parts: string[]): NewText => ({ subject, body: paragraphs(`Hi ${first},`, ...parts, sign), claims: [] });
    const text = (...parts: string[]): NewText => ({ subject: "", body: paragraphs(...parts), claims: [] });

    const reason: NewText = { ...email(`${offering.name} at ${company.name}`, opening, proof ?? "", question), claims };
    const useful = offering.useful ? email("Something that may help", `I can send you ${offering.useful}. It is useful with or without our help.`, "Would you like a copy?") : null;
    const look = signs ? email("Signs that are worth a look", `These are the first signs that we look for:\n${signs}`, `Do you see any of them at ${company.name}?`) : null;
    const close = email("Is this with someone else?", `If somebody else at ${company.name} owns this, I would be grateful for a name. If it is not a priority, tell me and I will not write again about it.`);
    const topic = lower(offering.name);

    const emails = campaign.filter((t) => t.channel === "email").map((t) => t.id);
    /** The texts that fit a touch, best first. */
    const choices = (touch: T.Touch): (NewText | null)[] => {
      switch (touch.channel) {
        case "email": {
          const place = emails.indexOf(touch.id);
          if (place === 0) return [reason, useful, look];
          return place === emails.length - 1 ? [close, look, useful] : [useful, look];
        }
        case "linkedin_invite":
          return [text(`Hi ${first}, I work on ${topic} at ${settings.senderFirm}. I would be glad to be connected.`)];
        case "linkedin":
          return [text(`Hi ${first}, one question about ${topic}. ${question}`), offering.useful ? text(`Hi ${first}, I can send you ${offering.useful}. Would you like a copy?`) : null];
        case "phone":
          return [
            text(`Ask: ${question}`, `If nobody answers: "Hi ${first}, this is ${sign} from ${settings.senderFirm}. I am calling about ${topic}. I will write to you, so you do not need to call back."`),
            text("Call at a different time of day than before.", `Ask: "Who looks after this at ${company.name}?"`, "If nobody answers, do not leave a second voicemail."),
          ];
        default:
          return [];
      }
    };
    // These templates have few texts. When all of them are used, the person writes the rest.
    const used = new Set(written.map((w) => w.body));
    const steps = touches.map((touch): NewText => {
      const next = choices(touch).find((c) => c !== null && !used.has(c.body)) ?? { ...text("[Write this one. The planner has no more templates for this channel.]"), subject: touch.channel === "email" ? offering.name : "" };
      used.add(next.body);
      return next;
    });
    return { plan, steps };
  }

  async post({ offering }: PostContext): Promise<NewStep> {
    return {
      channel: "linkedin_post",
      purpose: "Give people with this problem something useful, with no request.",
      subject: "",
      body: paragraphs(offering.problem, `Three signs that it is worth a closer look: ${offering.signs.map(lower).join("; ")}.`, offering.question),
      claims: [],
    };
  }

  /** Asks fixed questions, and puts each answer in its field. It has no knowledge of its own to add. */
  async develop({ subject, record, talks, personas }: DevelopContext) {
    const fields = FIELDS[subject];
    const last = talks.at(-1);
    const asked = talks.filter((t) => t.asks).map((t) => t.asks);
    const field = last?.author === "you" ? fields.find((f) => f.key === asked.at(-1)) : undefined;
    const suggestions = field && !/^(skip|next|no)\W*$/i.test(last!.text.trim()) ? fromAnswer(field.key, field.isList, last!.text, personas) : [];
    const left = fields.filter((f) => !asked.includes(f.key));
    // The emptiest field gives the most, so its question comes first.
    const size = (key: string) => ((record as unknown as Record<string, string | string[]>)[key] ?? "").length;
    const next = left.find((f) => size(f.key) === 0 && f.key !== "notes") ?? left[0];
    const start = suggestions.length > 0 ? "Accept what you want to keep. " : "";
    return next
      ? { text: `${start}${next.ask}`, asks: next.key, suggestions }
      : { text: `${start}That was the last question. Add a Claude key to discuss this in your own words.`, asks: null, suggestions };
  }

  async discover(): Promise<never> {
    throw new Refused("The planner needs a Claude key to describe an industry that has no starter set.");
  }

  async titles({ titles }: TitlesContext) {
    return titles.map((title) => ({ title, personaId: null }));
  }

  /** Compares the words of the sentence with the pains of each persona. The pain with the most shared words is the reason. */
  async propose({ text, personas, practices, partners, offerings, industries }: ProposeContext) {
    const wanted = meaning(text);
    const textOf = (p: T.Persona) => [p.name, p.responsibilities, ...p.problems, ...p.challenges, ...p.opportunities, ...p.measures].join(" ");
    const value = rarity(personas.map(textOf));
    const namesIndustry = (p: T.Persona) => overlap(meaning(pathTo(industries, p.industryId).at(-1)!.name), text, () => 1);
    const near = personas.map((persona) => {
      const lines = [...persona.problems, ...persona.opportunities, ...persona.challenges].map((line) => ({ line, size: overlap(wanted, line, value) })).sort((a, b) => b.size - a.size);
      return { persona, why: lines[0]?.size ? lines[0].line : persona.responsibilities, pain: lines.find((l) => l.size > 0 && persona.problems.includes(l.line)), size: overlap(wanted, textOf(persona), value) + (lines[0]?.size ?? 0) };
    });
    // If the sentence names an industry, its personas come first and the others are left out.
    const named = near.filter((n) => namesIndustry(n.persona) > 0);
    const pool = (named.length > 0 ? named : near).filter((n) => n.size > 0).sort((a, b) => b.size - a.size);
    const buyers = pool.filter((n) => n.size >= pool[0]!.size * 0.55).slice(0, MAX_NEW_BUYERS);

    const partner = partners.find((p) => mentions(text, p.name) || mentions(text, p.name.split(" ")[0]!));
    const describe = (p: T.Practice) => [p.name, p.summary, ...offerings.filter((o) => o.practiceId === p.id).map((o) => `${o.name} ${o.problem} ${o.keywords.join(" ")}`)].join(" ");
    const practiceValue = rarity(practices.map(describe));
    const practice = practices.map((p) => ({ p, size: overlap(wanted, describe(p), practiceValue) + 2 * overlap(wanted, p.name, () => 1) })).sort((a, b) => b.size - a.size)[0];
    const pain = buyers[0]?.pain?.line;
    return {
      name: shortName(text),
      problem: pain ? `${pain}.` : text.trim(),
      practiceId: practice && practice.size > 0 ? practice.p.id : null,
      partnerId: partner?.id ?? null,
      buyers: buyers.map(({ persona, why }) => ({ personaId: persona.id, why })),
      signs: [], poorFit: [], useful: "", question: "",
      // The match step without Claude looks for these words in a company's documents.
      keywords: [...new Set(`${text} ${pain ?? ""}`.toLowerCase().match(/[a-z]{4,}/g) ?? [])].filter((w) => meaning(w).size > 0).slice(0, 12),
    };
  }
}

const MAX_NAME_WORDS = 9;
const MIN_NAME_WORDS = 4;
/** A name can stop before one of these words. */
const LINKS = new Set(["for", "that", "which", "when", "by", "with", "using", "on", "in", "at", "to", "and", "from", "of"]);

/** The first part of the sentence, without "we help". A long one stops before a word that joins two parts. */
function shortName(text: string): string {
  const start = text.trim().replace(/^(?:we|i)\s+(?:can\s+)?(?:help|assist)\s+\S+\s+(?:to\s+)?/i, "").replace(/^(?:we|i)\s+/i, "").split(/[.,;:\n]| (?:so|because)\s/i)[0]!.trim();
  let words = start.split(/\s+/);
  if (words.length > MAX_NAME_WORDS) {
    const stop = words.slice(0, MAX_NAME_WORDS + 1).findLastIndex((w, i) => i >= MIN_NAME_WORDS && LINKS.has(w.toLowerCase()));
    words = words.slice(0, stop > 0 ? stop : MAX_NAME_WORDS);
    while (words.length > 1 && (LINKS.has(words.at(-1)!.toLowerCase()) || /^(?:the|a|an)$/i.test(words.at(-1)!))) words.pop();
  }
  const name = words.join(" ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function fromAnswer(key: string, isList: boolean, answer: string, personas: T.Persona[]): NewSuggestion[] {
  const basis = "you" as const;
  const why = "Your answer to the question above.";
  const edit = (action: "add" | "replace", after: string): NewSuggestion => ({ basis, why, change: { kind: "edit", field: key, action, before: "", after } });
  if (!isList) return [edit("replace", answer.trim())];
  const lines = answer.split("\n").map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean);
  if (key !== "personas") return lines.map((l) => edit("add", l));
  return lines.map((name): NewSuggestion => ({
    basis, why,
    change: {
      kind: "persona",
      // The same title in another industry tells which kind of role this is.
      draft: { name, kind: personaForTitle(name, personas)?.kind ?? "", buyingRole: "influences", responsibilities: "", measures: [], problems: [], challenges: [], opportunities: [], titles: [name.toLowerCase()] },
    },
  }));
}

const paragraphs = (...parts: string[]) => parts.filter(Boolean).join("\n\n");
const trimEnd = (text: string) => text.replace(/[.\s]+$/, "");
const lower = (text: string) => (/^[A-Z]{2}/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1));
