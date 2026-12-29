import { describe, expect, it } from "vitest";
import { previewImport, saveImport } from "../src/server/csv.ts";
import { addDays, addWeekdays, today } from "../src/shared/dates.ts";
import type { Engine } from "../src/server/engine.ts";
import { LocalEngine } from "../src/server/engine-local.ts";
import { evidenceIsValid } from "../src/server/evidence.ts";
import { buildReport, nextActions } from "../src/server/report.ts";
import { sample } from "./helpers.ts";

const TEODOR = "hv-c2";
const MARGUERITE = "hv-c3";

describe("sample data", () => {
  it("has a valid quote for every statement, signal and match", () => {
    const { store } = sample();
    const passages = new Map(store.all("passages").map((p) => [p.id, p]));
    const evidence = [
      ...store.all("statements").map((s) => s.evidence),
      ...store.all("signals").map((s) => s.evidence),
      ...store.all("matches").flatMap((m) => m.evidence),
    ];
    expect(evidence.length).toBeGreaterThan(20);
    expect(evidence.filter((e) => !evidenceIsValid(e, passages))).toEqual([]);
  });
  it("has drafts that pass every check", () => {
    const { store } = sample();
    const drafts = store.all("messages", { status: "draft" });
    expect(drafts).toHaveLength(5);
    expect(drafts.flatMap((m) => m.checks)).toEqual([]);
  });
});

describe("an engine that invents things", () => {
  const liar: Engine = Object.assign(new LocalEngine(), {
    research: async () => ({
      statements: [{ topic: "Growth", text: "They bought a rival.", status: "stated" as const, evidence: { passageId: "nope", quote: "We bought our largest rival." } }],
      signals: [],
    }),
    match: async () => [
      { personaId: "cno", offeringId: "nursing-time", problem: "", reason: "", counter: "", fit: 5, evidence: [{ passageId: "nope", quote: "Nurses are leaving every week" }], signalId: null, madeBy: "claude" as const },
      { personaId: "ceo", offeringId: "nursing-time", problem: "", reason: "", counter: "", fit: 5, evidence: [], signalId: null, madeBy: "claude" as const },
    ],
  });
  it("cannot save a statement or match without a real quote", async () => {
    const { store, workflow } = sample(liar);
    expect(await workflow.research("juniper-ridge")).toEqual({ statements: 0, signals: 0, discarded: 1 });
    expect(await workflow.match("juniper-ridge")).toEqual({ matches: 0, discarded: 2 });
    expect(store.all("matches", { companyId: "juniper-ridge" })).toEqual([]);
  });
});

describe("the full path without a key", () => {
  it("goes from a company name to an approved sequence", async () => {
    const { store, workflow } = sample();
    const company = store.insert("companies", { name: "New Company", industryId: "healthcare-providers", domain: "", about: "", location: "", cik: "", isSample: false });
    workflow.addSource(company.id, {
      title: "News", url: "", kind: "news", publishedOn: addDays(today(), -5),
      text: "New Company will open a contact center in May.\n\nPatients wait six weeks for an appointment, and each clinic controls its own scheduling.",
    });
    expect((await workflow.research(company.id)).statements).toBeGreaterThan(0);
    await workflow.match(company.id);
    const match = store.all("matches", { companyId: company.id, personaId: "patient-access" })[0]!;
    expect(match.offeringId).toBe("access-redesign");
    const contact = workflow.addContact({ companyId: company.id, name: "Test Person", title: "Director of Patient Access", email: "test@new.example" });

    await expect(workflow.addPerson("spring-contact-center", contact.id)).rejects.toThrow(/not accepted/i);
    store.update("matches", match.id, { status: "accepted" });
    const sequence = await workflow.addPerson("spring-contact-center", contact.id);
    const messages = store.all("messages", { sequenceId: sequence.id });
    expect(messages.map((m) => m.channel)).toEqual(["email", "linkedin_invite", "email", "email"]);
    for (const m of messages) expect(workflow.approve(m.id).status).toBe("approved");
    await expect(workflow.addPerson("spring-contact-center", contact.id)).rejects.toThrow(/already in a sequence/i);
  });
});

describe("research on a company with accepted matches", () => {
  it("keeps the matches and their reason to write", async () => {
    const { store, workflow } = sample();
    await workflow.research("harbor-valley");
    await workflow.match("harbor-valley");
    expect(store.get("matches", "hv-m1")).toMatchObject({ status: "accepted", signalId: "hv-cdio" });
    expect(store.find("matches", "hv-m4")).toBeNull();
    const perRole = store.all("matches", { companyId: "harbor-valley", personaId: "patient-access" });
    expect(new Set(perRole.map((m) => m.offeringId)).size).toBe(perRole.length);
  });
});

describe("approval", () => {
  const setup = () => {
    const s = sample();
    const sequence = s.store.all("sequences", { contactId: TEODOR })[0]!;
    return { ...s, sequence, messages: s.store.all("messages", { sequenceId: sequence.id }) };
  };
  it("is needed before a message is sent", () => {
    const { workflow, messages } = setup();
    expect(() => workflow.markSent(messages[0]!.id)).toThrow(/Approve/);
  });
  it("is removed when the text changes, but not when the date changes", () => {
    const { workflow, messages } = setup();
    const { id, body } = messages[0]!;
    workflow.approve(id);
    expect(workflow.editMessage(id, { scheduledOn: addWeekdays(today(), 9) }).status).toBe("approved");
    expect(workflow.editMessage(id, { body }).status).toBe("approved");
    expect(workflow.editMessage(id, { body: `${body}\nOne more line.` })).toMatchObject({ status: "draft", approvedHash: null });
  });
  it("does not survive a new recipient or a new postal address", () => {
    const { store, workflow, messages } = setup();
    workflow.approve(messages[0]!.id);
    store.update("contacts", TEODOR, { email: "other@harborvalley.example" });
    expect(() => workflow.markSent(messages[0]!.id)).toThrow(/changed after approval/);
    workflow.approve(messages[2]!.id);
    store.saveSettings({ postalAddress: "2 Other Street" });
    expect(() => workflow.markSent(messages[2]!.id)).toThrow(/changed after approval/);
  });
  it("needs a postal address for email and refuses blocked text", () => {
    const { store, workflow, messages } = setup();
    workflow.editMessage(messages[0]!.id, { body: "We saved 900 hours." });
    expect(() => workflow.approve(messages[0]!.id)).toThrow(/Number without a source/);
    store.saveSettings({ postalAddress: "" });
    expect(() => workflow.approve(messages[2]!.id)).toThrow(/postal address/);
    expect(workflow.approve(messages[1]!.id).status).toBe("approved");
  });
  it("cannot change a sent message", () => {
    const { workflow, messages } = setup();
    workflow.approve(messages[0]!.id);
    workflow.markSent(messages[0]!.id);
    expect(() => workflow.editMessage(messages[0]!.id, { body: "x" })).toThrow(/cannot be changed/);
  });
});

describe("outcomes", () => {
  const setup = async () => {
    const s = sample();
    s.store.insert("matches", { ...s.store.get("matches", "hv-m1"), id: "hv-extra", personaId: "cno" });
    const colleague = await s.workflow.addPerson("spring-contact-center", MARGUERITE);
    const sequence = s.store.all("sequences", { contactId: TEODOR })[0]!;
    const first = s.store.all("messages", { sequenceId: sequence.id })[0]!;
    s.workflow.approve(first.id);
    s.workflow.markSent(first.id);
    return { ...s, colleague, sequence, first };
  };
  it("a reply stops the remaining steps and pauses colleagues", async () => {
    const { store, workflow, colleague, sequence, first } = await setup();
    workflow.recordOutcome(first.id, "interested");
    expect(store.get("sequences", sequence.id).status).toBe("stopped");
    expect(store.all("messages", { sequenceId: sequence.id }).map((m) => m.status)).toEqual(["sent", "cancelled", "cancelled", "cancelled"]);
    expect(store.get("sequences", colleague.id).status).toBe("paused");
    const waiting = store.all("messages", { sequenceId: colleague.id })[0]!;
    expect(() => workflow.approve(waiting.id)).toThrow(/paused/);
    workflow.setSequence(colleague.id, "resume");
    expect(workflow.approve(waiting.id).status).toBe("approved");
    expect(nextActions(workflow).map((a) => a.action)).toContain("Answer and offer two times to talk");
  });
  it("an opt-out stops everything for that person only", async () => {
    const { store, workflow, colleague, first } = await setup();
    workflow.recordOutcome(first.id, "opt-out");
    expect(workflow.rank().find((r) => r.contact.id === TEODOR)?.hold).toBe("Opted out");
    expect(store.get("sequences", colleague.id).status).toBe("active");
    await expect(workflow.addPerson("spring-contact-center", TEODOR)).rejects.toThrow(/opted out/);
  });
  it("starts colleagues on different days", async () => {
    const { store, colleague, first } = await setup();
    expect(store.all("messages", { sequenceId: colleague.id })[0]!.scheduledOn > first.scheduledOn).toBe(true);
  });
});

describe("calendar", () => {
  it("respects the daily email limit", async () => {
    const { store, workflow } = sample();
    store.saveSettings({ emailsPerDay: 1, peoplePerCompany: 10 });
    for (const [i, title] of ["VP Patient Access", "Director Patient Access", "VP Access"].entries()) {
      const c = workflow.addContact({ companyId: "harbor-valley", name: `Person ${i}`, title, email: `p${i}@x.example` });
      await workflow.addPerson("spring-contact-center", c.id);
    }
    const days = store.all("messages", { channel: "email", status: "draft" }).map((m) => m.scheduledOn);
    expect(new Set(days).size).toBe(days.length);
  });
});

describe("contacts from a file", () => {
  it("adds good rows and explains the others", async () => {
    const { workflow, store } = sample();
    const { rows, newCompanies, skipped } = await previewImport(store, workflow.engine,
      `\uFEFFFirst Name,Last Name,Job Title,Company,Email,Opted out
Ada,Quill,"VP, Nursing",Harbor Valley Health,ada@hv.example,
Teodor,Lindqvist,VP,Harbor Valley Health,,
Bo,Nix,CFO,Unknown Co,bo@u.example,
Cy,Poe,CFO,Harbor Valley Health,not-an-address,
Di,Rao,CFO,Harbor Valley Health,di@hv.example,yes`,
      {},
    );
    expect(skipped.map((x) => x.row)).toEqual([3, 5]);
    expect(newCompanies).toEqual([{ name: "Unknown Co", people: 1, industryId: null }]);
    expect(store.all("contacts", { name: "Ada Quill" })).toEqual([]);
    expect(() => saveImport(workflow, { rows, newCompanies: [], remember: true })).toThrow(/Choose an industry for Unknown Co/);
    expect(saveImport(workflow, { rows, newCompanies: [{ name: "Unknown Co", industryId: "banks" }], remember: true })).toMatchObject({ added: 3, companies: [{ name: "Unknown Co" }] });
    expect(store.all("contacts", { name: "Ada Quill" })[0]?.personaId).toBe("cno");
    expect(store.all("contacts", { name: "Di Rao" })[0]?.optedOut).toBe(true);
  });
});

describe("report", () => {
  it("counts people once, whatever number of messages they had", () => {
    const report = buildReport(sample().workflow);
    expect(report.totals).toEqual({ companies: 4, people: 8, messages: 19, contacted: 8, replied: 4, positive: 2, meetings: 2, opportunities: 1, bounced: 1 });
    expect(report.byStep.map((s) => [s.contacted, s.replied])).toEqual([[8, 1], [6, 1], [5, 2]]);
    expect(report.byPersona.reduce((n, r) => n + r.contacted, 0)).toBe(8);
  });
});
