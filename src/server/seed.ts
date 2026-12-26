import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type * as T from "../shared/types.ts";
import { addDays, addWeekdays, onWeekday, today } from "./dates.ts";
import type { Store } from "./db.ts";
import type { NewStep } from "./engine.ts";
import { LocalEngine } from "./engine-local.ts";
import { quoteIsIn } from "./evidence.ts";
import { Workflow } from "./workflow.ts";

const ROOT = join(import.meta.dirname, "../..");
// The files belong to this repository, and the tests load all of them.
const load = (path: string) => parse(readFileSync(join(ROOT, path), "utf8"));
const ago = (days: number) => addDays(today(), -days);

export function loadPacks(store: Store): void {
  for (const file of readdirSync(join(ROOT, "packs")).filter((f) => f.endsWith(".yaml"))) {
    const { personas, ...industry } = load(`packs/${file}`);
    store.insert("industries", industry);
    for (const persona of personas) store.insert("personas", { ...persona, industryId: industry.id });
  }
}

export function loadSample(store: Store): void {
  const firm = load("sample/firm.yaml");
  store.saveSettings(firm.settings);
  for (const offering of firm.offerings) store.insert("offerings", offering);

  const workflow = new Workflow(store, new LocalEngine());
  const industryId = store.all("industries")[0]!.id;
  for (const entry of load("sample/companies.yaml").companies) loadCompany(workflow, industryId, entry);
  const campaigns = load("sample/campaign.yaml");
  loadOpenCampaign(workflow, campaigns.open);
  loadFinishedCampaign(workflow, industryId, campaigns.finished);
}

function loadCompany(workflow: Workflow, industryId: string, entry: any): void {
  const { store } = workflow;
  const { id: companyId, name, domain, about } = entry;
  store.insert("companies", { id: companyId, cik: "", name, domain, about, industryId, isSample: true });
  for (const { daysAgo, ...source } of entry.sources) workflow.addSource(companyId, { ...source, publishedOn: ago(daysAgo) });

  const evidence = (quote: string) => evidenceFor(store, companyId, quote);
  for (const { quote, ...s } of entry.statements) store.insert("statements", { ...s, companyId, evidence: evidence(quote) });
  for (const { quote, daysAgo, lastsDays, ...s } of entry.signals) {
    store.insert("signals", { ...s, companyId, happenedOn: ago(daysAgo), expiresOn: addDays(ago(daysAgo), lastsDays), evidence: evidence(quote) });
  }
  for (const { quotes, signal, ...m } of entry.matches) {
    store.insert("matches", { ...m, companyId, signalId: signal, evidence: quotes.map(evidence), madeBy: "sample" });
  }
  for (const contact of entry.contacts) store.insert("contacts", { ...workflow.addContact({ ...contact, companyId, origin: "Sample data" }), ...replace(store, contact) });
}

/** Gives a sample contact its fixed id, so other sample files can refer to it. */
function replace(store: Store, contact: { id: string; name: string }): { id: string } {
  const made = store.all("contacts").find((c) => c.name === contact.name)!;
  store.remove("contacts", made.id);
  return { id: contact.id };
}

function evidenceFor(store: Store, companyId: string, quote: string): T.Evidence {
  const passage = store.passagesOf(companyId).find((p) => quoteIsIn(p.text, quote));
  if (!passage) throw new Error(`Sample quote not found for ${companyId}: "${quote}"`);
  return { passageId: passage.id, quote };
}

function loadOpenCampaign(workflow: Workflow, entry: any): void {
  const { store } = workflow;
  store.insert("campaigns", { id: entry.id, name: entry.name, offeringId: entry.offeringId, createdOn: today() });
  for (const person of entry.people) {
    const { companyId } = store.get("contacts", person.contactId);
    const steps: NewStep[] = person.steps.map((step: any) => ({
      ...step,
      claims: step.claims.map((c: any): T.Claim => ({
        text: c.text,
        support: c.proof
          ? { kind: "proof", offeringId: entry.offeringId, quote: c.proof }
          : { kind: "passage", ...evidenceFor(store, companyId, c.quote) },
      })),
    }));
    workflow.saveSequence({ campaignId: entry.id, contactId: person.contactId, matchId: person.matchId, plan: person.plan, steps, start: addWeekdays(today(), 1), writer: "you" });
  }
  workflow.savePost(entry.id, { channel: "linkedin_post", subject: "", ...entry.post }, addWeekdays(today(), 2), "you");
}

/** Makes sent messages and outcomes in the past, so that the report has something to show. */
function loadFinishedCampaign(workflow: Workflow, industryId: string, entry: any): void {
  const { store } = workflow;
  const start = onWeekday(ago(entry.startedDaysAgo));
  store.insert("campaigns", { id: entry.id, name: entry.name, offeringId: entry.offeringId, createdOn: start });
  for (const { id, name } of entry.companies) {
    store.insert("companies", { id, cik: "", name, industryId, domain: "", about: "Part of the finished sample campaign. No research is loaded.", isSample: true });
  }
  for (const person of entry.people) {
    const contact = workflow.addContact({ companyId: person.company, name: person.name, title: person.title, origin: "Sample data" });
    const match = store.insert("matches", {
      companyId: person.company, personaId: contact.personaId!, offeringId: entry.offeringId, signalId: null, status: "accepted", madeBy: "sample",
      problem: "Sample history", reason: "Sample history", counter: "Sample history", fit: 3, evidence: [],
    });
    const sequence = store.insert("sequences", {
      campaignId: entry.id, contactId: contact.id, matchId: match.id, status: "finished", statusReason: "Sample history",
      plan: { reason: "Sample history", problem: "", offering: "Nursing time and virtual nursing", proof: "", ask: "" },
    });
    let last = { id: "", day: start };
    for (let step = 1; step <= person.stepsSent; step++) {
      const day = addWeekdays(start, (step - 1) * 4);
      const { id } = store.insert("messages", {
        campaignId: entry.id, sequenceId: sequence.id, step, channel: "email", purpose: "Sample history", subject: "Sample history",
        body: "The text of finished sample messages is not included.", claims: [], checks: [], scheduledOn: day, status: "sent", approvedHash: null, sentOn: day, writer: "you", originalBody: "", mailId: null,
      });
      last = { id, day };
    }
    store.update("contacts", contact.id, { lastContactedOn: last.day });
    person.outcomes.forEach((kind: T.OutcomeKind, i: number) =>
      store.insert("outcomes", { messageId: last.id, contactId: contact.id, kind, happenedOn: addDays(last.day, 2 + i * 6), note: "" }),
    );
  }
}
