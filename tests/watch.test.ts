import { describe, expect, it } from "vitest";
import { addDays, today } from "../src/server/dates.ts";
import { likelyRange } from "../src/shared/compare.ts";
import { compare } from "../src/server/analysis.ts";
import { type NewFinding, Watch, eventFor, isAbout, readFilings, readGdelt } from "../src/server/watch.ts";
import { sample } from "./helpers.ts";

const news = (title: string, url = `https://n.example/${title.length}`): NewFinding => ({ title, url, publisher: "n.example", publishedOn: addDays(today(), -2), kind: "news" });

describe("reading public data", () => {
  it("reads GDELT articles and explains its errors", () => {
    const body = JSON.stringify({ articles: [{ url: "https://a.example/1", title: "Harbor Valley ' s new plan , explained", seendate: "20261220T101500Z", domain: "a.example" }, { url: "javascript:x", title: "Bad", seendate: "20261220T101500Z", domain: "" }] });
    expect(readGdelt(body)).toEqual([{ title: "Harbor Valley's new plan, explained", url: "https://a.example/1", publisher: "a.example", publishedOn: "2026-12-20", kind: "news" }]);
    expect(readGdelt("{}")).toEqual([]);
    expect(() => readGdelt("The specified phrase is too short.")).toThrow(/phrase is too short/);
  });
  it("keeps only the filings that can matter", () => {
    const day = addDays(today(), -10);
    const recent = { form: ["8-K", "8-K", "4", "10-K", "8-K"], filingDate: [day, day, day, day, "2020-01-01"], items: ["5.02,9.01", "7.01,9.01", "", "", "2.01"], accessionNumber: ["1-1", "1-2", "1-3", "1-4", "1-5"], primaryDocument: ["a.htm", "b.htm", "c", "d.htm", "e.htm"] };
    const found = readFilings(JSON.stringify({ cik: "0000000042", name: "Sample Inc", filings: { recent } }));
    expect(found.map((f) => f.title)).toEqual(["Sample Inc changed a director or a senior officer", "Sample Inc filed its annual report"]);
    expect(found[0]!.url).toBe("https://www.sec.gov/Archives/edgar/data/42/11/a.htm");
  });
});

describe("headlines", () => {
  it.each([
    ["Harbor Valley names new nursing chief", "Harbor Valley Health", true],
    ["Harbor seals return to the valley", "Harbor Valley Health", false],
    ["HCA to buy three hospitals", "HCA Healthcare", true],
    ["A mercy for travelers", "Mercy Health", false],
    ["Mercy Health opens clinic", "Mercy Health", true],
  ])("%s", (title, company, expected) => expect(isAbout(title, company)).toBe(expected));
  it("finds the kind of event", () => {
    const industry = sample().store.get("industries", "healthcare-providers");
    expect(eventFor("Harbor Valley announces merger with Lake Health", industry)).toBe("Merger or affiliation");
    expect(eventFor("X Inc changed a director or a senior officer", industry)).toBe("New leader");
    expect(eventFor("Five facts about X", industry)).toBe("");
  });
});

describe("the watch", () => {
  const setup = (found: () => NewFinding[]) => {
    const s = sample();
    return { ...s, watch: new Watch(s.store, { news: async () => found(), filings: async () => [] }, 0) };
  };
  it("saves each story once and ignores other companies", async () => {
    const story = news("Harbor Valley Health names a new nursing chief");
    const { watch, store } = setup(() => [story, { ...story, url: "https://copy.example", title: `${story.title} - Copy Daily` }, news("Weather for the weekend")]);
    expect(await watch.check("harbor-valley")).toEqual({ added: 1, problems: [] });
    expect(await watch.check("harbor-valley")).toEqual({ added: 0, problems: [] });
    expect(store.all("findings")).toHaveLength(1);
  });
  it("does not search for the invented sample companies unless asked", async () => {
    const { watch } = setup(() => { throw new Error("must not run"); });
    expect(await watch.check()).toEqual({ added: 0, problems: [] });
  });
  it("reports a failure and continues", async () => {
    const { watch, store } = setup(() => { throw new Error("offline"); });
    store.insert("companies", { name: "Real Co", industryId: "healthcare-providers", domain: "", about: "", location: "", cik: "", isSample: false });
    expect(await watch.check()).toEqual({ added: 0, problems: ["Real Co: offline"] });
    expect(store.note("watch")).toBeNull();
  });
  it("gives a new reason to write to a person who did not answer", async () => {
    const { watch, store, workflow } = setup(() => [news("Alder Falls Regional will open a virtual nursing unit")]);
    const person = () => workflow.rank().find((r) => r.contact.name === "Emeric Solano")!;
    expect(person().hold).toMatch(/No new reason/);
    await watch.check("past-alder");
    const finding = store.all("findings")[0]!;
    expect(finding.event).toBe("New program or site");
    expect(() => workflow.useFinding(finding.id, ["hv-m1"])).toThrow(/at this company/);
    workflow.useFinding(finding.id, [person().match!.id]);
    expect(person()).toMatchObject({ hold: null, signal: { title: finding.title } });
    expect(person().factors.find((f) => f.key === "reason")!.points).toBeGreaterThan(20);
    expect(() => workflow.useFinding(finding.id, [])).toThrow(/already/);
  });
});

describe("comparing results", () => {
  const row = (label: string, positive: number, contacted: number) => ({ label, positive, contacted, replied: positive });
  it("needs two groups of 20", () => expect(compare("role", [row("A", 5, 19), row("B", 1, 40)]).text).toMatch(/Not enough/));
  it("does not claim a small difference", () => expect(compare("role", [row("A", 5, 30), row("B", 3, 30)])).toMatchObject({ isClear: false }));
  it("reports a large one", () => expect(compare("role", [row("A", 20, 40), row("B", 2, 40)])).toMatchObject({ isClear: true }));
  it("agrees with a published Wilson interval", () => {
    const [low, high] = likelyRange(10, 100);
    expect(low).toBeCloseTo(0.0552, 3);
    expect(high).toBeCloseTo(0.1744, 3);
  });
});

describe("lessons from earlier messages", () => {
  it("keeps what the person changed and what got a positive reply", () => {
    const { store, workflow } = sample();
    const sequence = store.all("sequences", { contactId: "hv-c2" })[0]!;
    const [first, , third] = store.all("messages", { sequenceId: sequence.id });
    workflow.editMessage(third!.id, { body: `${third!.body}\nA new last line.` });
    for (const m of [first!, third!]) { workflow.approve(m.id); workflow.markSent(m.id); }
    workflow.recordOutcome(first!.id, "interested");
    expect(workflow.lessons("healthcare-providers")).toEqual({ patterns: [], edits: [{ before: third!.body, after: `${third!.body}\nA new last line.` }], worked: [{ industry: "Healthcare providers", body: first!.body }] });
  });
});
