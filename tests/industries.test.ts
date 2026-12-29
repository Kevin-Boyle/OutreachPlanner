import { describe, expect, it } from "vitest";
import { lessonsFrom } from "../src/server/analysis.ts";
import { createApi } from "../src/server/api.ts";
import { previewImport } from "../src/server/csv.ts";
import { addDays, today } from "../src/shared/dates.ts";
import { buildReport } from "../src/server/report.ts";
import { loadHistory, loadPacks } from "../src/server/seed.ts";
import { changeBetween } from "../src/shared/compare.ts";
import { STATES, stateOf, tidyPlace } from "../src/shared/places.ts";
import { sample } from "./helpers.ts";

const withHistory = () => {
  const made = sample();
  loadHistory(made.store);
  return made;
};

describe("places", () => {
  it.each([
    ["Madison, Wisconsin", "Madison, WI"], ["Madison,  wi, United States", "Madison, WI"], ["Madison, WI 53703", "Madison, WI"],
    ["Washington, DC", "Washington, DC"], ["Toronto, Ontario", "Toronto, Ontario"], ["", ""],
  ])("%s", (text, tidy) => expect(tidyPlace(text)).toBe(tidy));
  it("finds the state, and does not guess one", () => {
    expect(["Austin, Texas", "Oregon", "Toronto, Ontario", ""].map(stateOf)).toEqual(["TX", "OR", null, null]);
  });
  it("gives each state its own square", () => {
    expect(new Set(Object.values(STATES).map(([, column, row]) => `${column}/${row}`)).size).toBe(51);
  });
  it("reads a location, or a city and a state, from a CSV file", async () => {
    const { workflow, store } = sample();
    const placeIn = async (csv: string) => (await previewImport(store, workflow.engine, csv, { companyId: "harbor-valley" })).rows[0]!.location;
    expect(await placeIn("Name,Title,City,State\nAda Quill,COO,Port Merrow,Washington")).toBe("Port Merrow, WA");
    expect(await placeIn("Name,Title,Location\nBo Quill,CFO,\"Reno, Nevada\"")).toBe("Reno, NV");
  });
});

describe("one industry at a time", () => {
  const get = async (path: string) => (await createApi(withHistory().workflow).request(`http://localhost/api${path}`)).json() as Promise<any>;
  it("limits every list", async () => {
    expect((await get("/companies?industry=banks")).every((c: any) => c.industryId === "banks")).toBe(true);
    expect((await get("/people?industry=banks")).every((r: any) => r.company.industryId === "banks")).toBe(true);
    expect((await get("/campaigns?industry=banks")).map((c: any) => c.id)).toEqual(["history-ai", "history-systems"]);
    expect((await get("/today?industry=banks")).drafts).toEqual([]);
    expect((await get("/calendar?from=2020-01-01&to=2040-01-01&industry=banks")).messages.every((m: any) => m.campaign.includes("past year"))).toBe(true);
    expect((await get("/companies?industry=none")).error).toMatch(/No industries record/);
  });
  it("has reports that add up to the report for all", async () => {
    const [all, banks, healthcare] = await Promise.all(["/report", "/report?industry=banks", "/report?industry=healthcare-providers"].map(get));
    expect(banks.totals.people + healthcare.totals.people).toBe(all.totals.people);
    expect(all.months.reduce((n: number, m: any) => n + m.contacted, 0)).toBe(all.totals.people);
  });
  it("updates a pack without a reset", () => {
    const { store } = sample();
    store.update("personas", "cno", { kind: "" });
    loadPacks(store);
    expect(store.get("personas", "cno").kind).toBe("Front line");
  });
});

describe("lessons across industries", () => {
  it("separates what works in both, what works in one, and what is not tried", () => {
    const { lessons } = buildReport(withHistory().workflow);
    expect(lessons.map((l) => [l.kind, l.topic, l.industryIds])).toEqual([
      ["shared", "reason to write", ["banks", "healthcare-providers"]],
      ["single", "length of the first email", ["healthcare-providers"]],
      ["single", "offering", ["banks"]],
      ["try", "reason to write", ["healthcare-payers", "pharmacy-benefit-managers"]],
      ["try", "length of the first email", ["healthcare-payers", "pharmacy-benefit-managers"]],
      ["try", "offering", ["healthcare-payers", "healthcare-providers", "pharmacy-benefit-managers"]],
    ]);
  });
  it("does not suggest an offering that has no role in the industry", () => {
    const { workflow, store } = withHistory();
    store.update("offerings", "ai-oversight", { industryIds: ["banks"] });
    expect(buildReport(workflow).lessons.some((l) => l.kind === "try" && l.topic === "offering")).toBe(false);
  });
  it("says nothing when there are too few people", () => expect(lessonsFrom(sample().store).found).toEqual([]));
  it("does not count an event that came after the message", () => {
    const { workflow, store } = withHistory();
    const count = () => buildReport(workflow).comparisons[0]!.industries.map((i) => i.options.find((o) => o.label === "Recent event")!.contacted);
    expect(count()).toEqual([40, 40]);
    const signal = store.all("signals").find((s) => s.title === "New outpatient center")!;
    store.update("signals", signal.id, { happenedOn: today() });
    expect(count()).toEqual([40, 35]);
  });
  it("leaves out a person who had too little time to answer", () => {
    const { workflow, store } = withHistory();
    const { months, totals } = buildReport(workflow);
    const answered = new Set(store.all("outcomes").map((o) => o.contactId));
    const quiet = store.all("sequences", { status: "finished" }).find((s) => !answered.has(s.contactId))!;
    for (const m of store.all("messages", { sequenceId: quiet.id })) store.update("messages", m.id, { sentOn: addDays(today(), -3) });
    const after = buildReport(workflow);
    const people = (rows: typeof months) => rows.reduce((n, m) => n + m.contacted, 0);
    expect(after.totals.people).toBe(totals.people);
    expect(people(after.months)).toBe(people(months) - 1);
  });
  it("names a change only when both periods are large enough and far apart", () => {
    const t = (positive: number, contacted: number) => ({ positive, contacted, replied: positive });
    expect([changeBetween(t(2, 40), t(16, 40)), changeBetween(t(16, 40), t(2, 40)), changeBetween(t(5, 40), t(8, 40)), changeBetween(t(1, 19), t(16, 40))]).toEqual(["up", "down", "none", "unknown"]);
  });
  it("gives the lessons to the next draft, with the same industry first", () => {
    const { patterns } = withHistory().workflow.lessons("healthcare-providers");
    expect(patterns).toHaveLength(3);
  });
});
