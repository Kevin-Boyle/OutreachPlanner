import { describe, expect, it } from "vitest";
import { checkMessage, numbersIn, similarity } from "../src/server/checks.ts";
import { addWeekdays, onWeekday } from "../src/shared/dates.ts";
import { mentions } from "../src/server/engine-local.ts";
import { quoteIsIn, toPassages } from "../src/server/evidence.ts";
import { historyHold, holdReason, personaForTitle, score } from "../src/server/rank.ts";
import { nonprofitSource } from "../src/server/sources/propublica.ts";
import { annualReportSections, htmlToText, newestAnnualReport } from "../src/server/sources/sec.ts";
import type * as T from "../src/shared/types.ts";
import { sample } from "./helpers.ts";

describe("quote check", () => {
  const text = "We spent $48 million on “agency labor” last year.\nIt is too much.";
  it("accepts exact words with different quote marks and spaces", () => {
    expect(quoteIsIn(text, 'on "agency labor"  last year. It is')).toBe(true);
  });
  it.each(["We spent $84 million on", "we spent $48 million", "$48", ""])("rejects %j", (quote) => {
    expect(quoteIsIn(text, quote)).toBe(false);
  });
});

describe("passages", () => {
  it("keeps every word and limits the length", () => {
    const long = Array.from({ length: 300 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const passages = toPassages(`Short start.\n\n${long}\n\nShort end.`);
    expect(passages.join(" ").split(/\s+/)).toHaveLength(300 * 5 + 4);
    expect(Math.max(...passages.map((p) => p.length))).toBeLessThan(800);
  });
});

describe("dates", () => {
  it("moves weekends to Monday and counts only weekdays", () => {
    expect(onWeekday("2026-12-26")).toBe("2026-12-28");
    expect(addWeekdays("2026-12-24", 3)).toBe("2026-12-29");
  });
});

describe("titles", () => {
  const personas = sample().store.all("personas", { industryId: "healthcare-providers" });
  it.each([
    ["CIO", "cio"],
    ["Sr. VP, Patient Access", "patient-access"],
    ["Senior Vice President of Nursing", "cno"],
    ["Chief Medical Information Officer", "cmio"],
    ["Chief Digital and Information Officer", "cio"],
    ["Senior Application Analyst", undefined],
    ["Vice President", undefined],
  ])("%s", (title, id) => expect(personaForTitle(title, personas)?.id).toBe(id));
});

describe("score", () => {
  const weights = { fit: 35, reason: 25, influence: 20, relationship: 10, reachability: 10 };
  const contact = { id: "c", companyId: "co", name: "A", title: "CNO", personaId: "cno", email: "a@b.example", emailVerified: true, linkedin: "", location: "", relationship: "past client", origin: "", optedOut: false, lastContactedOn: null, notes: "" } satisfies T.Contact;
  const persona = { id: "cno", buyingRole: "decides", name: "CNO" } as T.Persona;
  const match = { offeringId: "o", fit: 5, evidence: [{}], status: "accepted" } as T.Match;
  const signal = { title: "Event", happenedOn: "2026-01-01", expiresOn: "2026-04-01", personaIds: ["cno"] } as T.Signal;

  it("gives all points to a perfect case", () => {
    expect(score({ contact, persona, match, signal, weights, today: "2026-01-01" }).score).toBe(100);
  });
  it("gives fewer points as the event gets older, and none after it expires", () => {
    const reason = (today: string) => score({ contact, persona, match, signal, weights, today }).factors.find((f) => f.key === "reason")!.points;
    expect(reason("2026-01-01")).toBe(25);
    expect(reason("2026-02-15")).toBeLessThan(25);
    expect(reason("2026-03-31")).toBeGreaterThanOrEqual(12);
    expect(reason("2026-04-01")).toBe(0);
  });
  it("holds people back for each rule", () => {
    const base = { contact, match, hasOpenSequence: false, openAtCompany: 0, history: null, settings: { quietDays: 30, peoplePerCompany: 3 }, today: "2026-02-01" };
    expect(holdReason(base)).toBeNull();
    expect(holdReason({ ...base, contact: { ...contact, optedOut: true } })).toBe("Opted out");
    expect(holdReason({ ...base, contact: { ...contact, lastContactedOn: "2026-01-20" } })).toMatch(/last 30 days/);
    expect(holdReason({ ...base, contact: { ...contact, lastContactedOn: "2026-01-02" } })).toBeNull();
    expect(holdReason({ ...base, match: { ...match, status: "proposed" } })).toMatch(/not accepted/);
    expect(holdReason({ ...base, match: { ...match, offeringId: null } })).toMatch(/No good match/);
    expect(holdReason({ ...base, openAtCompany: 3 })).toMatch(/3 people/);
  });
});

describe("earlier contact", () => {
  const contact = { emailVerified: false } as T.Contact;
  const hold = (kind: T.OutcomeKind | null, today = "2026-02-01", verified = false) =>
    historyHold({ contact: { ...contact, emailVerified: verified }, outcomes: kind ? [{ kind, happenedOn: "2026-01-01" } as T.Outcome] : [], matchWasUsed: true, hasNewReason: false, today });
  it("holds a person for the reason they gave", () => {
    expect(hold("not interested")).toMatch(/not interested/);
    expect(hold("meeting")).toMatch(/conversation/);
    expect(hold("later")).toMatch(/wait/);
    expect(hold("later", "2026-04-01")).toBeNull();
    expect(hold("bounce")).toMatch(/did not work/);
  });
  it("needs a new match after a sequence with no answer", () => {
    expect(hold(null)).toMatch(/No new reason/);
    expect(historyHold({ contact, outcomes: [], matchWasUsed: true, hasNewReason: true, today: "2026-02-01" })).toBeNull();
  });
});

describe("message checks", () => {
  const passages = new Map([["p1", { text: "We spent $48 million on agency labor." }]]);
  const offerings = new Map([["o1", { proof: ["Four units returned 47 minutes per shift."] }]]);
  const claim: T.Claim = { text: "Agency cost", support: { kind: "passage", passageId: "p1", quote: "We spent $48 million on agency labor." } };
  const check = (body: string, claims: T.Claim[] = [], others: string[] = []) =>
    checkMessage({ message: { channel: "email", subject: "Hello", body, claims }, passages, offerings, others }).map((c) => `${c.level}: ${c.rule}`);

  it("accepts a number that a quote supports", () => expect(check("You spent $48 million.", [claim])).toEqual([]));
  it("blocks a number that no quote supports", () => expect(check("You spent $49 million.", [claim])).toEqual(["block: Number without a source"]));
  it("blocks a claim with a changed quote", () => {
    const changed = { ...claim, support: { ...claim.support, quote: "We spent $50 million on agency labor." } } as T.Claim;
    expect(check("You spent a lot.", [changed])).toEqual(["block: Source not found"]);
  });
  it("blocks proof that is not in the catalog", () => {
    expect(check("It works.", [{ text: "x", support: { kind: "proof", offeringId: "o1", quote: "Ten units returned 90 minutes." } }])).toContain("block: Source not found");
  });
  it("blocks placeholders and warns about common phrases", () => {
    expect(check("Hi [name], just checking in.")).toEqual(["block: Unfinished text", "warn: Common phrase"]);
  });
  it("warns about copies", () => {
    const body = "We help teams agree on scheduling rules before the new center opens in the spring.";
    expect(check(`Hi Ana, ${body}`, [], [`Hi Bo, ${body}`])).toEqual(["warn: Almost the same as another message"]);
    expect(similarity(body, "A completely different set of words goes here today.")).toBe(0);
  });
  it("allows the length of a meeting", () => expect(numbersIn("Can we talk for 20 minutes? We have 1,200 beds.")).toEqual(["1200"]));
});

describe("keywords", () => {
  it("finds words at a word start only", () => {
    expect(mentions("Patients waited", "wait")).toBe(true);
    expect(mentions("We await news", "wait")).toBe(false);
    expect(mentions("their EHR", "EHR")).toBe(true);
    expect(mentions("ehrlich", "EHR")).toBe(false);
  });
});

describe("SEC filings", () => {
  const filler = (word: string) => `<p>${`${word} is described in this sentence with enough words to pass the filter. `.repeat(3)}</p>`;
  const html = `<html><head><title>x</title></head><body>
    <div>Item 1. Business 3</div><div>Item 1A. Risk Factors 9</div><div>Item 7. Management&#8217;s Discussion 20</div><div>Item 7A. Market risk 30</div>
    <h2>Item 1.&nbsp;Business</h2>${filler("Hospital")}<p>12</p><h2>Item 1A. Risk Factors</h2>${filler("Danger")}
    <h2>Item 7. Management&#8217;s Discussion</h2>${filler("Margin")}<h2>Item 7A. Market risk</h2>${filler("Interest")}</body></html>`;
  it("keeps the business and results sections, not the table of contents or the risks", () => {
    const text = annualReportSections(htmlToText(html));
    expect(text).toContain("Hospital is described");
    expect(text).toContain("Margin is described");
    expect(text).not.toMatch(/Danger|Interest|^12$/m);
  });
  it("finds the newest 10-K", () => {
    const recent = { form: ["8-K", "10-K", "10-K"], accessionNumber: ["1", "2", "3"], primaryDocument: ["a", "b", "c"], filingDate: ["2026-03-01", "2026-02-01", "2025-02-01"] };
    expect(newestAnnualReport({ name: "X", filings: { recent } })).toEqual({ accession: "2", document: "b", date: "2026-02-01" });
  });
});

describe("nonprofit filings", () => {
  it("writes figures as sentences, newest first", () => {
    const source = nonprofitSource("123456789", {
      organization: { name: "Sample Hospital" },
      filings_with_data: [
        { tax_prd_yr: 2023, totrevenue: 900_000, totfuncexpns: 1_000_000 },
        { tax_prd_yr: 2024, totrevenue: 2_500_000, totfuncexpns: 2_000_000, totassetsend: 0, totliabend: 1_250_000_000 },
      ],
    });
    expect(source.title).toBe("Form 990 figures, 2023 to 2024");
    expect(source.text.split("\n\n")).toEqual([
      "In tax year 2024, Sample Hospital reported revenue of $2.5 million. Expenses were $2.0 million. The result was a surplus of $500,000. Assets at the end of the year were $0. Liabilities were $1.25 billion.",
      "In tax year 2023, Sample Hospital reported revenue of $900,000. Expenses were $1.0 million. The result was a loss of $100,000.",
    ]);
  });
});
