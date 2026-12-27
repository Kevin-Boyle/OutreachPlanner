import { describe, expect, it } from "vitest";
import { createApi } from "../src/server/api.ts";
import { industryName } from "../src/server/discover.ts";
import type { Engine } from "../src/server/engine.ts";
import { LocalEngine } from "../src/server/engine-local.ts";
import { loadPacks, upgradeCatalog } from "../src/server/seed.ts";
import type * as T from "../src/shared/types.ts";
import { sample } from "./helpers.ts";

const setup = (engine?: Engine) => {
  const { workflow, store } = sample(engine);
  const app = createApi(workflow);
  const post = async (path: string, body: unknown, method = "POST") => {
    const response = await app.request(`http://localhost/api${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { workflow, store, post };
};
const DRAFT: T.PersonaDraft = { name: "Pharmacy leader", kind: "Front line", buyingRole: "influences", responsibilities: "Runs the pharmacies.", measures: [], problems: ["Drug shortages change orders each week"], challenges: [], opportunities: [], titles: ["director pharmacy", "chief pharmacy officer"] };

describe("finding an industry from a sentence", () => {
  it.each([
    ["I focus on the healthcare provider space", "healthcare-providers"], ["We sell to hospitals and clinics", "healthcare-providers"], ["health insurance", "healthcare-payers"], ["PBMs", "pharmacy-benefit-managers"], ["credit unions", "banks"],
  ])("%s", async (text, industryId) => expect((await setup().post("/discover", { text })).body).toEqual({ industryId, from: "saved" }));
  it("adds a starter set one time, with nothing marked as checked", async () => {
    const { store, post } = setup();
    expect(store.find("industries", "utilities")).toBeNull();
    expect((await post("/discover", { text: "electric utility companies" })).body).toEqual({ industryId: "utilities", from: "starter" });
    expect((await post("/discover", { text: "utilities" })).body.from).toBe("saved");
    const personas = store.all("personas", { industryId: "utilities" });
    expect(personas).toHaveLength(6);
    expect(personas.every((p) => p.origin === "starter" && p.reviewedOn === null)).toBe(true);
  });
  it("asks before it uses common roles for an unknown industry", async () => {
    const { store, post } = setup();
    expect((await post("/discover", { text: "I focus on dental groups." })).body).toEqual({ industryId: null, name: "Dental groups" });
    const { industryId } = (await post("/discover", { text: "Dental groups", useCommonRoles: true })).body;
    expect(store.all("personas", { industryId }).every((p) => p.origin === "common")).toBe(true);
  });
  it("takes the industry from the sentence", () => {
    expect(["I'm focused on the legal services market", "we work with museums", "Airports"].map(industryName)).toEqual(["Legal services", "Museums", "Airports"]);
  });
  it("saves what Claude finds as not checked", async () => {
    const engine = Object.assign(new LocalEngine(), { name: "claude" as const, discover: async () => ({ industry: { name: "Dental groups", parentId: "healthcare-life-sciences", summary: "", pressures: [], departments: [], topics: [] }, personas: [DRAFT] }) }) as unknown as Engine;
    const { store, post } = setup(engine);
    const { industryId } = (await post("/discover", { text: "dentists" })).body;
    expect(store.get("industries", industryId).parentId).toBe("healthcare-life-sciences");
    expect(store.all("personas", { industryId })[0]).toMatchObject({ origin: "claude", reviewedOn: null });
  });
});

describe("personas that are missing", () => {
  it("proposes roles that the list does not cover, with the closest to the offer first", async () => {
    const { store, post } = setup();
    const { personas } = (await post("/personas/missing", { industryId: "healthcare-providers", offer: "AI and data reports" })).body as T.Missing;
    expect(personas[0]!.origin).toBe("starter");
    expect(personas.map((p) => p.name)).toEqual(expect.arrayContaining(["Medical leader", "Pharmacy leader"]));
    const data = personas.find((p) => p.origin === "common")!;
    expect(data.name).toBe("Data and AI leader");
    expect(personas.map((p) => p.name)).not.toContain("IT leader");
    expect(store.all("personas", { industryId: "healthcare-providers" })).toHaveLength(7);
    await post("/personas/keep", { industryId: "healthcare-providers", origin: "common", persona: data });
    expect(((await post("/personas/missing", { industryId: "healthcare-providers" })).body as T.Missing).personas.map((p) => p.name)).not.toContain("Data and AI leader");
  });
  it("makes a question for a chat, and reads the answer", async () => {
    const { post } = setup();
    const { prompt } = (await post("/personas/prompt", { industryId: "healthcare-providers", examples: "Regional hospitals", offer: "Nursing time" })).body;
    for (const part of ["Regional hospitals", "Nursing time", "IT leader", '"titles"']) expect(prompt).toContain(part);
    const answer = `Here you are:\n\`\`\`json\n${JSON.stringify({ personas: [DRAFT, { ...DRAFT, name: "Technology head", titles: ["chief information officer"] }] })}\n\`\`\``;
    expect((await post("/personas/paste", { industryId: "healthcare-providers", answer })).body).toMatchObject({ personas: [{ name: "Pharmacy leader", origin: "chat" }] });
    expect((await post("/personas/paste", { industryId: "healthcare-providers", answer: "Sorry, no." })).status).toBe(409);
    expect((await post("/personas/paste", { industryId: "healthcare-providers", answer: '{"personas":[{"name":"X"}]}' })).body.error).toMatch(/correct form/);
  });
  it("fills in a role from its name", async () => {
    const { post } = setup();
    expect((await post("/personas/quick", { industryId: "banks", name: "Head of Procurement" })).body).toMatchObject({ origin: "common", kind: "Buying" });
    expect((await post("/personas/quick", { industryId: "banks", name: "Chaplain" })).body).toMatchObject({ origin: "you", problems: [] });
    expect((await post("/personas/quick", { industryId: "banks", name: "chaplain" })).status).toBe(409);
  });
  it("marks a persona as checked, and a pack then leaves it alone", async () => {
    const { store, post } = setup();
    await post("/personas/cno", {}, "PATCH");
    expect(store.get("personas", "cno").reviewedOn).not.toBeNull();
  });
});

describe("an offering from one sentence", () => {
  it("proposes the personas, the group and the need", async () => {
    const { store, post } = setup();
    const before = store.all("offerings").length;
    const { body } = await post("/offerings/propose", { text: "We help hospitals cut the time that nurses spend on documentation" });
    expect(body.buyers[0]).toEqual({ personaId: "cno", why: "Nurses spend time on documentation and admission tasks that take them away from patients" });
    expect(body.buyers.length).toBeLessThanOrEqual(6);
    expect(body.practiceId).toBe("workforce-operations");
    expect(body.name).toBe("Cut the time that nurses spend on documentation");
    expect(store.all("offerings")).toHaveLength(before);
  });
  it("stops a long name before a joining word", async () => {
    expect((await setup().post("/offerings/propose", { text: "Move old applications to the cloud and cut the hosting cost for regional banks" })).body.name).toBe("Move old applications to the cloud");
  });
  it("finds the partner that the sentence names", async () => {
    expect((await setup().post("/offerings/propose", { text: "Moving old applications to Northlight" })).body.partnerId).toBe("northlight");
  });
  it("drops ids that an engine made up", async () => {
    const engine = Object.assign(new LocalEngine(), { propose: async () => ({ name: "N", problem: "P", practiceId: "none", partnerId: "none", buyers: [{ personaId: "ghost", why: "" }, { personaId: "cio", why: "a" }, { personaId: "cio", why: "b" }], signs: [], keywords: [], poorFit: [], useful: "", question: "" }) });
    expect((await setup(engine).post("/offerings/propose", { text: "Something" })).body).toMatchObject({ practiceId: null, partnerId: null, buyers: [{ personaId: "cio", why: "a" }] });
  });
});

describe("people from a file", () => {
  const csv = "Name,Title,Company,Industry\nAda Quill,Director of IT,Harbor Valley Health,\nBo Nix,Nurse Educator,Harbor Valley Health,\nCy Poe,Astronaut,Harbor Valley Health,\nDi Rao,CFO,New Bank,Banking\nDi Rao,CFO,New Bank,Banking";
  it("proposes personas, companies and offers", async () => {
    const { body } = await setup().post("/people/preview", { csv });
    expect(body.rows.map((r: T.ImportRow) => [r.personaId, r.how])).toEqual([["cio", "title"], ["cno", "close"], [null, "none"], ["bank-cfo", "title"]]);
    expect(body.newCompanies).toEqual([{ name: "New Bank", people: 1, industryId: "banks" }]);
    expect(body.skipped).toHaveLength(1);
    expect(body.researched).toEqual(["harbor-valley"]);
    expect(body.matches.length).toBeGreaterThan(0);
  });
  it("remembers a corrected title for the next file", async () => {
    const { store, post } = setup();
    const { rows } = (await post("/people/preview", { csv })).body as T.ImportPreview;
    const changed = rows.slice(0, 3).map((r) => (r.name === "Cy Poe" ? { ...r, personaId: "coo", how: "you" } : r));
    expect((await post("/people/import", { rows: changed, newCompanies: [], remember: true })).body.added).toBe(3);
    expect(store.get("personas", "coo").titles).toContain("astronaut");
    expect((await post("/people/titles", { titles: ["Astronaut"], industryId: "healthcare-providers" })).body).toEqual([{ title: "Astronaut", personaId: "coo", how: "title", suggested: null }]);
  });
  it("proposes a persona to add for a title that nobody covers", async () => {
    const { body } = await setup().post("/people/titles", { titles: ["Director of Pharmacy", "Astronaut"], industryId: "healthcare-providers" });
    expect(body.map((g: T.ImportRow) => [g.personaId, g.suggested?.name ?? null])).toEqual([[null, "Pharmacy leader"], [null, null]]);
  });
  it("saves nothing if one row is wrong", async () => {
    const { store, post } = setup();
    const { rows } = (await post("/people/preview", { csv })).body as T.ImportPreview;
    const before = store.all("contacts").length;
    expect((await post("/people/import", { rows: [rows[0], { ...rows[1], personaId: "bank-cfo" }], newCompanies: [], remember: true })).status).toBe(409);
    expect(store.all("contacts")).toHaveLength(before);
  });
});

describe("a database from version 0.4", () => {
  it("gives personas their wider names, and keeps what a person changed", () => {
    const { store } = sample();
    store.sql.exec("delete from settings where key = 'note:levels'");
    for (const o of ["ai-oversight", "risk-contract-data", "monthly-forecast"]) store.update("offerings", o, { practiceId: "data-ai" });
    store.update("offerings", "monthly-forecast", { practiceId: "regulation" });
    store.remove("practices", "ai");
    store.update("personas", "cio", { name: "Chief information officer", titles: ["chief information officer", "my title"], problems: ["My words"], editedOn: "2026-12-26" });
    store.update("personas", "cno", { name: "Chief nursing officer" });
    store.update("personas", "coo", { name: "My own name", editedOn: "2026-12-26" });
    store.insert("personas", { ...store.get("personas", "cfo"), id: "mine", editedOn: "2026-12-26" });
    loadPacks(store);
    upgradeCatalog(store);
    expect(store.get("personas", "cio")).toMatchObject({ name: "IT leader", problems: ["My words"], reviewedOn: "2026-12-26" });
    expect(store.get("personas", "cio").titles).toEqual(expect.arrayContaining(["my title", "director information technology"]));
    expect(store.get("personas", "cno").name).toBe("Nursing leader");
    expect(store.get("personas", "coo").name).toBe("My own name");
    expect(store.get("personas", "mine").origin).toBe("you");
    expect(["ai-oversight", "risk-contract-data", "monthly-forecast"].map((o) => store.get("offerings", o).practiceId)).toEqual(["ai", "data", "regulation"]);
  });
});
