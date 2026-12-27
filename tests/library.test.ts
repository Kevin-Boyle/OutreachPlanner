import { describe, expect, it } from "vitest";
import { createApi } from "../src/server/api.ts";
import { Store } from "../src/server/db.ts";
import type { Engine } from "../src/server/engine.ts";
import { LocalEngine } from "../src/server/engine-local.ts";
import { loadPacks, upgradeCatalog } from "../src/server/seed.ts";
import { isFor, leaves, pathTo, personasOf, tree, within } from "../src/shared/catalog.ts";
import type * as T from "../src/shared/types.ts";
import { sample } from "./helpers.ts";

const setup = (engine?: Engine) => {
  const { workflow, store } = sample(engine);
  const app = createApi(workflow);
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(`http://localhost/api${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { workflow, store, call };
};

describe("industry levels", () => {
  const { store, workflow } = sample();
  const industries = store.all("industries");
  it("puts providers, payers and pharmacy benefit managers in one wider industry", () => {
    expect([...within(industries, "healthcare-life-sciences")].sort()).toEqual(["healthcare-life-sciences", "healthcare-payers", "healthcare-providers", "pharmacy-benefit-managers"]);
    expect(pathTo(industries, "healthcare-payers").map((i) => i.id)).toEqual(["healthcare-life-sciences", "healthcare-payers"]);
    expect(leaves(industries)).toHaveLength(4);
    expect(tree(industries)).toHaveLength(industries.length);
  });
  it("uses an offering for a wider industry in each narrower one", () => {
    const offering = { industryIds: ["healthcare-life-sciences"], kinds: ["Finance"], personaIds: [] };
    expect(personasOf(offering, store.all("personas"), industries).map((p) => p.id).sort()).toEqual(["cfo", "payer-cfo", "pbm-cfo"]);
    expect(isFor(offering, industries, "banks")).toBe(false);
  });
  it("gives an engine only the offerings for the industry of the company", () => {
    const ids = workflow.offeringsIn("banks").map((o) => o.id);
    expect(ids).toContain("ai-oversight");
    expect(ids).not.toContain("nursing-time");
    expect(workflow.offeringsIn("banks").find((o) => o.id === "ai-oversight")!.personaIds.sort()).toEqual(["bank-cio", "bank-digital", "bank-risk"]);
  });
  it("shows everything inside a wider industry", async () => {
    const { call } = setup();
    const ids = (await call("GET", "/companies?industry=healthcare-life-sciences")).body.map((c: T.Company) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["harbor-valley", "bracken-mutual", "quillfeather"]));
    expect(ids).not.toContain("tessaline");
  });
  it("stops a circle, and a company in a wider industry", async () => {
    const { call } = setup();
    expect((await call("PATCH", "/industries/healthcare-life-sciences", { parentId: "healthcare-payers" })).status).toBe(409);
    expect((await call("POST", "/companies", { name: "Wide", industryId: "healthcare-life-sciences" })).body.error).toMatch(/Choose one of them/);
  });
  it("moves a company, and gives its people personas from the new industry", async () => {
    const { call, store } = setup();
    expect((await call("PATCH", "/companies/juniper-ridge", { industryId: "healthcare-payers" })).status).toBe(200);
    expect(store.get("contacts", "jr-c2").personaId).toBe("payer-compliance");
    expect(store.get("contacts", "jr-c3").personaId).toBeNull();
    expect((await call("PATCH", "/companies/harbor-valley", { industryId: "banks" })).body.error).toMatch(/open sequences/);
  });
  it("does not clear the fields that a request leaves out", async () => {
    const { call, store } = setup();
    await call("PATCH", "/companies/harbor-valley", { cik: "123" });
    expect(store.get("companies", "harbor-valley")).toMatchObject({ cik: "123", location: "Port Merrow, WA" });
  });
});

describe("practice areas and partners", () => {
  it("moves offerings, and keeps a group that is in use", async () => {
    const { call, store } = setup();
    const { body: practice } = await call("POST", "/practices", { name: "Cloud", summary: "" });
    await call("POST", "/offerings/move", { offeringIds: ["ai-oversight", "nursing-time"], practiceId: practice.id });
    expect(store.all("offerings", { practiceId: practice.id })).toHaveLength(2);
    expect((await call("DELETE", `/practices/${practice.id}`)).status).toBe(409);
    await call("POST", "/offerings/move", { offeringIds: ["ai-oversight", "nursing-time"], practiceId: null });
    expect((await call("DELETE", `/practices/${practice.id}`)).status).toBe(200);
  });
  it("holds one joint offering for each partner and offering", async () => {
    const { call } = setup();
    const joint = { partnerId: "northlight", offeringId: "ai-oversight", stage: "idea", ours: "", theirs: "" };
    expect((await call("POST", "/joints", joint)).status).toBe(201);
    expect((await call("POST", "/joints", joint)).body.error).toMatch(/already in the list/);
  });
  it("finds a partner in the company's own documents", async () => {
    const { partners } = (await setup().call("GET", "/companies/bracken-mutual")).body;
    expect(partners).toEqual([{ partnerId: "corvane", evidence: expect.objectContaining({ quote: "We will start to use Corvane Service in the contact center next summer." }) }]);
  });
  it("does not use an archived offering or persona", async () => {
    const { call, workflow } = setup();
    await call("PATCH", "/offerings/ai-oversight", { archived: true });
    await call("PATCH", "/personas/bank-cio", { archived: true });
    expect(workflow.offeringsIn("banks").some((o) => o.id === "ai-oversight" || o.personaIds.includes("bank-cio"))).toBe(false);
    expect(workflow.addContact({ companyId: "tessaline", name: "New Person", title: "Chief Information Officer" }).personaId).toBeNull();
  });
});

describe("questions without Claude", () => {
  it("puts an accepted answer in the persona, and the pack does not replace it", async () => {
    const { call, store } = setup();
    const about = { subject: "persona", subjectId: "payer-cio" };
    const first = (await call("POST", "/talks", { ...about, text: "" })).body as T.Talk[];
    expect(first[0]).toMatchObject({ author: "questions", asks: "problems" });
    const next = (await call("POST", "/talks", { ...about, text: "- Two claims systems\n- 3 teams for one change" })).body.at(-1) as T.Talk;
    expect(next.asks).toBe("challenges");
    expect(next.suggestions.map((s) => (s.change as any).after)).toEqual(["Two claims systems", "3 teams for one change"]);
    await call("POST", `/talks/${next.id}/suggestions/${next.suggestions[0]!.id}`, { accept: true, after: "Two claims systems since 2021" });
    await call("POST", `/talks/${next.id}/suggestions/${next.suggestions[1]!.id}`, { accept: false });
    expect((await call("POST", `/talks/${next.id}/suggestions/${next.suggestions[1]!.id}`, { accept: true })).status).toBe(409);
    loadPacks(store);
    const saved = store.get("personas", "payer-cio");
    expect(saved.problems).toHaveLength(3);
    expect(saved.problems.at(-1)).toBe("Two claims systems since 2021");
  });
  it("makes a persona from a job title, with the kind from other industries", async () => {
    const { call, store } = setup();
    const { body: industry } = await call("POST", "/industries", { name: "Drug makers", summary: "", parentId: "healthcare-life-sciences", pressures: [], departments: [] });
    const about = { subject: "industry", subjectId: industry.id };
    await call("POST", "/talks", { ...about, text: "" });
    await call("POST", "/talks", { ...about, text: "skip" });
    const talk = (await call("POST", "/talks", { ...about, text: "Chief Information Officer\nHead of trials" })).body.at(-1) as T.Talk;
    for (const s of talk.suggestions) await call("POST", `/talks/${talk.id}/suggestions/${s.id}`, { accept: true });
    expect(store.all("personas", { industryId: industry.id }).map((p) => [p.name, p.kind])).toEqual([["Chief Information Officer", "Technology"], ["Head of trials", ""]]);
  });
});

describe("suggestions from an engine", () => {
  it("drops the ones that cannot be made, and never takes proof from general knowledge", async () => {
    const edit = (field: string, action: "add" | "replace" | "remove", before: string, after: string, basis: T.Basis = "general") => ({ basis, why: "", change: { kind: "edit" as const, field, action, before, after } });
    const engine = Object.assign(new LocalEngine(), {
      develop: async () => ({ text: "Here.", asks: null, suggestions: [
        edit("proof", "add", "", "We saved 40 percent."), edit("personaIds", "add", "", "cio"), edit("signs", "remove", "Not in the list", ""),
        edit("signs", "add", "", "high nurse turnover"), edit("problem", "replace", "", "Nurses lose an hour each shift."), edit("signs", "replace", "Agency labor cost", "Agency cost above plan"),
      ] }),
    });
    const { call, store } = setup(engine);
    const talk = (await call("POST", "/talks", { subject: "offering", subjectId: "nursing-time", text: "Help" })).body.at(-1) as T.Talk;
    expect(talk.suggestions.map((s) => (s.change as any).field)).toEqual(["problem", "signs"]);
    expect((talk.suggestions[0]!.change as any).before).toBe(store.get("offerings", "nursing-time").problem);
    store.update("offerings", "nursing-time", { signs: ["Other"] });
    expect((await call("POST", `/talks/${talk.id}/suggestions/${talk.suggestions[1]!.id}`, { accept: true })).body.error).toMatch(/changed after/);
  });
});

describe("a database from an earlier version", () => {
  /** Removes what version 0.4 added, and leaves what a person had. */
  const old = () => {
    const { store } = sample();
    for (const id of ["bracken-mutual", "quillfeather"]) store.remove("companies", id);
    for (const j of store.all("joints")) store.remove("joints", j.id);
    const kept = ["access-redesign", "nursing-time", "systems-after-merger", "risk-contract-data", "ai-oversight", "account-opening"];
    for (const o of store.all("offerings")) {
      if (kept.includes(o.id)) store.update("offerings", o.id, { practiceId: null, industryIds: [], kinds: [], ...(o.id === "systems-after-merger" ? { personaIds: ["cio", "cfo", "bank-cio", "bank-cfo", "bank-coo"] } : {}) });
      else store.remove("offerings", o.id);
    }
    for (const p of store.all("practices").reverse()) store.remove("practices", p.id);
    store.sql.exec("delete from settings where key = 'note:catalog'");
    store.insert("offerings", { ...store.get("offerings", "nursing-time"), id: "mine", name: "My offering", personaIds: ["cno"] });
    store.update("offerings", "ai-oversight", { personaIds: ["cio"], problem: "My own words" });
    return store;
  };
  it("keeps the person's records, and puts the sample ones in practice areas", () => {
    const store = old();
    const before = { contacts: store.all("contacts"), messages: store.all("messages") };
    loadPacks(store);
    upgradeCatalog(store);
    expect(store.get("offerings", "mine")).toMatchObject({ name: "My offering", practiceId: null, industryIds: ["healthcare-providers"] });
    expect(store.get("offerings", "ai-oversight")).toMatchObject({ problem: "My own words", practiceId: "ai", industryIds: ["healthcare-providers"], personaIds: ["cio"], kinds: [] });
    expect(store.get("offerings", "systems-after-merger")).toMatchObject({ industryIds: [], kinds: ["Technology", "Finance"] });
    expect(store.all("contacts")).toEqual(expect.arrayContaining(before.contacts));
    expect(store.all("messages")).toEqual(before.messages);
    expect(store.find("companies", "bracken-mutual")).not.toBeNull();
    store.remove("companies", "bracken-mutual");
    upgradeCatalog(store);
    expect(store.find("companies", "bracken-mutual")).toBeNull();
  });
  it("adds no sample records for a firm that is not the invented one", () => {
    const store = old();
    store.saveSettings({ senderFirm: "Real firm" });
    upgradeCatalog(store);
    expect(store.all("practices")).toEqual([]);
    expect(store.get("offerings", "nursing-time").industryIds).toEqual(["healthcare-providers"]);
  });
  it("starts empty without the sample", () => {
    const store = new Store(":memory:");
    loadPacks(store);
    upgradeCatalog(store);
    expect(store.all("offerings")).toEqual([]);
  });
});
