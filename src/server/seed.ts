import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type * as T from "../shared/types.ts";
import { addDays, addWeekdays, onWeekday, today } from "../shared/dates.ts";
import type { Store } from "./db.ts";
import { enroll, fillDrafts } from "./campaigns.ts";
import type { NewText } from "./engine.ts";
import { LocalEngine } from "./engine-local.ts";
import { quoteIsIn } from "./evidence.ts";
import { Workflow } from "./workflow.ts";

const ROOT = join(import.meta.dirname, "../..");
// The files belong to this repository, and the tests load all of them.
const load = (path: string) => parse(readFileSync(join(ROOT, path), "utf8"));
const HEALTHCARE = "healthcare-providers";
const ago = (days: number) => addDays(today(), -days);

/** Adds new packs and new text in old ones. It runs at each start, so a change to a pack does not need a reset. */
export function loadPacks(store: Store): void {
  // A wider industry must be in the database before the industries that are part of it.
  for (const sector of load(`packs/${SECTORS}`).sectors) save(store, "industries", { ...NO_DETAILS, ...sector });
  for (const file of readdirSync(join(ROOT, "packs")).filter((f) => f.endsWith(".yaml") && f !== SECTORS)) {
    const { personas, aliases: _, ...industry } = load(`packs/${file}`);
    save(store, "industries", { parentId: null, ...industry });
    for (const persona of personas) save(store, "personas", { challenges: [], opportunities: [], ...persona, industryId: industry.id });
  }
}

const SECTORS = "sectors.yaml";
const NO_DETAILS = { parentId: null, departments: [], vocabulary: [], topics: [], events: [] };

/** A record that a person changed in the app keeps those changes. */
function save(store: Store, table: "industries" | "personas", { id, ...row }: any): void {
  const saved = store.find(table, id);
  if (!saved) store.insert(table, { id, editedOn: null, ...(table === "personas" ? { notes: "", origin: "starter", reviewedOn: null, archived: false } : {}), ...row });
  else if (!saved.editedOn) store.update(table, id, row);
}

/**
 * Prepares a database from version 0.3 or earlier. It runs one time and changes only what is empty or never edited.
 * It adds the new sample records only while the invented firm is still in Setup.
 */
export function upgradeCatalog(store: Store): void {
  splitPractices(store);
  if (store.note(CATALOG)) return;
  const personas = store.all("personas");
  for (const o of store.all("offerings").filter((x) => x.industryIds.length === 0 && x.kinds.length === 0)) {
    store.update("offerings", o.id, { industryIds: [...new Set(personas.filter((p) => o.personaIds.includes(p.id)).map((p) => p.industryId))] });
  }
  const isSampleFirm = store.settings().senderFirm === load("sample/firm.yaml").settings.senderFirm;
  if (isSampleFirm) {
    loadCatalog(store);
    const workflow = new Workflow(store, new LocalEngine());
    for (const entry of load("sample/companies.yaml").companies) if (entry.addedLater && !store.find("companies", entry.id)) loadCompany(workflow, entry);
  }
  store.saveNote(CATALOG, today());
}

/** Prepares a database from version 0.4: smaller practice areas inside the sample ones, and the origin of each persona. */
function splitPractices(store: Store): void {
  if (store.note(LEVELS)) return;
  const packs: { personas: T.Persona[] }[] = readdirSync(join(ROOT, "packs")).filter((f) => f.endsWith(".yaml") && f !== SECTORS).map((f) => load(`packs/${f}`));
  const packed = new Set(packs.flatMap((x) => x.personas.map((p) => p.id)));
  for (const p of store.all("personas")) if (!packed.has(p.id)) store.update("personas", p.id, { origin: "you", reviewedOn: p.editedOn });
  // A persona that a person changed keeps the changes. It gets the wider name only if it still has the old one, and the new titles in addition to its own.
  for (const { id, name, titles } of packs.flatMap((p) => p.personas)) {
    const saved = store.find("personas", id);
    if (!saved?.editedOn) continue;
    store.update("personas", id, { name: saved.name === OLD_NAMES[id] ? name : saved.name, titles: [...new Set([...saved.titles, ...titles])], reviewedOn: saved.editedOn });
  }
  const { practices, offerings } = load("sample/firm.yaml");
  for (const { parentId, ...practice } of practices.filter((p: T.Practice) => p.parentId && store.find("practices", p.parentId))) {
    if (!store.find("practices", practice.id)) store.insert("practices", { ...practice, parentId });
    // An offering that a person moved is not in the old practice area, so it stays where it is.
    for (const o of offerings.filter((x: T.Offering) => x.practiceId === practice.id)) if (store.find("offerings", o.id)?.practiceId === parentId) store.update("offerings", o.id, { practiceId: practice.id });
  }
  store.saveNote(LEVELS, today());
}

const LEVELS = "levels";
/** The names in version 0.4, which were single job titles. */
const OLD_NAMES: Record<string, string> = {
  "pbm-clinical": "Chief pharmacy officer",
  "pbm-cio": "Chief information officer",
  "pbm-cfo": "Chief financial officer",
  "payer-medical": "Chief medical officer",
  "payer-cio": "Chief information officer",
  "payer-operations": "Chief operating officer",
  "payer-cfo": "Chief financial officer",
  "bank-coo": "Chief operating officer",
  "bank-cfo": "Chief financial officer",
  "bank-cio": "Chief information officer",
  "bank-retail": "Head of retail banking",
  "cno": "Chief nursing officer",
  "cio": "Chief information officer",
  "coo": "Chief operating officer",
  "cfo": "Chief financial officer",
};
const CATALOG = "catalog";
/** The personas that two sample offerings had before version 0.4. If they are the same, nobody changed them. */
const OLD_PERSONAS: Record<string, string> = {
  "systems-after-merger": "cio,cfo,bank-cio,bank-cfo,bank-coo",
  "ai-oversight": "cio,cmio,compliance,bank-cio,bank-risk,bank-digital",
  "risk-contract-data": "cfo,cmio",
};

/** Adds the sample practice areas, offerings and partners that are missing. */
function loadCatalog(store: Store): void {
  const { practices, offerings, partners, joints } = load("sample/firm.yaml");
  for (const practice of practices) if (!store.find("practices", practice.id)) store.insert("practices", { parentId: null, ...practice });
  for (const offering of offerings) {
    const saved = store.find("offerings", offering.id);
    if (!saved) store.insert("offerings", { ...offering, archived: false });
    else {
      const { practiceId, industryIds, kinds, personaIds } = offering;
      if (!saved.practiceId) store.update("offerings", saved.id, { practiceId });
      if (saved.personaIds.join() === OLD_PERSONAS[saved.id]) store.update("offerings", saved.id, { industryIds, kinds, personaIds });
    }
  }
  for (const partner of partners) if (!store.find("partners", partner.id)) store.insert("partners", partner);
  for (const joint of joints) if (!store.find("joints", joint.id)) store.insert("joints", joint);
}

export function loadSample(store: Store): void {
  const firm = load("sample/firm.yaml");
  store.saveSettings(firm.settings);
  loadCatalog(store);
  store.saveNote(CATALOG, today());
  store.saveNote(LEVELS, today());

  const workflow = new Workflow(store, new LocalEngine());
  for (const entry of load("sample/companies.yaml").companies) loadCompany(workflow, entry);
  const campaigns = load("sample/campaign.yaml");
  loadOpenCampaign(workflow, campaigns.open);
  loadFinishedCampaign(workflow, campaigns.finished);
}

function loadCompany(workflow: Workflow, entry: any): void {
  const { store } = workflow;
  const { id: companyId, name, domain, about, location, industryId = HEALTHCARE } = entry;
  store.insert("companies", { id: companyId, cik: "", name, domain, about, location, industryId, isSample: true });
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
  store.insert("campaigns", { id: entry.id, name: entry.name, offeringId: entry.offeringId, createdOn: today(), touches: entry.touches.map((t: any) => ({ subject: "", body: "", removed: false, ...t })) });
  const campaign = store.get("campaigns", entry.id);
  const start = addWeekdays(today(), 1);
  const batch = store.insert("batches", { campaignId: entry.id, name: "Batch 1", startsOn: start });
  for (const person of entry.people) {
    const { companyId } = store.get("contacts", person.contactId);
    const steps = person.steps.map((step: any): NewText => ({
      subject: step.subject,
      body: step.body,
      claims: step.claims.map((c: any): T.Claim => ({
        text: c.text,
        support: c.proof
          ? { kind: "proof", offeringId: entry.offeringId, quote: c.proof }
          : { kind: "passage", ...evidenceFor(store, companyId, c.quote) },
      })),
    }));
    const match = store.get("matches", person.matchId);
    const sequence = enroll(workflow, campaign, batch, {
      match, contact: store.get("contacts", person.contactId), persona: store.get("personas", match.personaId), offering: store.get("offerings", entry.offeringId), signal: null,
    });
    fillDrafts(workflow, sequence.id, campaign.touches.map((t) => t.id), steps, "you", person.plan);
  }
  workflow.savePost(entry.id, { channel: "linkedin_post", subject: "", ...entry.post }, addWeekdays(today(), 2), "you");
}

/** Makes sent messages and outcomes in the past, so that the report has something to show. */
function loadFinishedCampaign(workflow: Workflow, entry: any): void {
  const { store } = workflow;
  const start = onWeekday(ago(entry.startedDaysAgo));
  store.insert("campaigns", { id: entry.id, name: entry.name, offeringId: entry.offeringId, createdOn: start, touches: pastTouches(entry.id) });
  for (const { id, name, location } of entry.companies) {
    store.insert("companies", { id, cik: "", name, location, industryId: HEALTHCARE, domain: "", about: "Part of the finished sample campaign. No research is loaded.", isSample: true });
  }
  for (const person of entry.people) {
    const contact = workflow.addContact({ companyId: person.company, name: person.name, title: person.title, origin: "Sample data" });
    loadSequence(store, { contact, campaign: entry, body: entry.body, signalId: null, start, steps: person.stepsSent, kinds: person.outcomes });
  }
}

interface PastSequence {
  contact: T.Contact;
  campaign: { id: string; offeringId: string };
  body: string;
  signalId: string | null;
  start: string;
  steps: number;
  kinds: T.OutcomeKind[];
}

const PAST_TOUCHES = 3;
const PAST_GAP = 4;
const pastTouches = (campaignId: string): T.Touch[] => Array.from({ length: PAST_TOUCHES }, (_, i) => ({
  id: `${campaignId}-${i + 1}`, channel: "email", day: i * PAST_GAP, purpose: "Sample history", subject: "", body: "", removed: false,
}));

/** Makes one finished sequence. All replies belong to the last message that was sent. */
function loadSequence(store: Store, { contact, campaign, body, signalId, start, steps, kinds }: PastSequence): void {
  const { companyId, personaId } = contact;
  const match =
    store.all("matches", { companyId, personaId: personaId!, offeringId: campaign.offeringId })[0] ??
    store.insert("matches", {
      companyId, personaId: personaId!, offeringId: campaign.offeringId, signalId, status: "accepted", madeBy: "sample",
      problem: "Sample history", reason: "Sample history", counter: "Sample history", fit: 3, evidence: [],
    });
  // People who started in the same month are one batch.
  const batches = store.all("batches", { campaignId: campaign.id });
  const batch = batches.find((b) => b.startsOn.slice(0, 7) === start.slice(0, 7)) ?? store.insert("batches", { campaignId: campaign.id, name: `Batch ${batches.length + 1}`, startsOn: start });
  const sequence = store.insert("sequences", {
    campaignId: campaign.id, contactId: contact.id, matchId: match.id, batchId: batch.id, startsOn: start, status: "finished", statusReason: "Sample history",
    plan: { reason: "Sample history", problem: "", offering: store.get("offerings", campaign.offeringId).name, proof: "", ask: "" },
  });
  let last = { id: "", day: start };
  for (let step = 1; step <= steps; step++) {
    const day = addWeekdays(start, (step - 1) * PAST_GAP);
    const { id } = store.insert("messages", {
      campaignId: campaign.id, sequenceId: sequence.id, touchId: `${campaign.id}-${step}`, fixedDate: false, step, channel: "email", purpose: "Sample history", subject: "Sample history",
      body, claims: [], checks: [], scheduledOn: day, status: "sent", approvedHash: null, sentOn: day, writer: "you", originalBody: "", mailId: null,
    });
    last = { id, day };
  }
  store.update("contacts", contact.id, { lastContactedOn: last.day });
  kinds.forEach((kind, i) => store.insert("outcomes", { messageId: last.id, contactId: contact.id, kind, happenedOn: addDays(last.day, 2 + i * 6), note: "" }));
}

const GROUP_COMPANIES = 4;
const FIRST_DAYS_AGO = 345;
const LAST_DAYS_AGO = 25;

/** Makes a year of invented results. The groups in the file decide how many people gave a positive reply. */
export function loadHistory(store: Store): void {
  const { people, messages, industries } = load("sample/history.yaml");
  const workflow = new Workflow(store, new LocalEngine());
  let made = 0;
  for (const { industryId, event, campaigns, groups, companies } of industries) {
    for (const { titles: _, ...campaign } of campaigns) store.insert("campaigns", { ...campaign, createdOn: ago(FIRST_DAYS_AGO), touches: pastTouches(campaign.id) });
    companies.forEach(([name, location]: [string, string], i: number) => {
      const group = groups[i % groups.length];
      const round = Math.floor(i / groups.length);
      const campaign = campaigns[group.campaign ?? round % campaigns.length];
      const length: "short" | "long" = group.length ?? (round % 2 ? "long" : "short");
      const start = onWeekday(ago(Math.round(FIRST_DAYS_AGO - (i / (companies.length - 1)) * (FIRST_DAYS_AGO - LAST_DAYS_AGO))));
      const company = store.insert("companies", { name, location, industryId, domain: "", cik: "", about: "Part of the invented results from the last year.", isSample: true });
      const signalId = group.event ? loadEvent(workflow, company, event, addDays(start, -20)) : null;
      // The positive replies of a group are divided between its companies.
      const positives = Math.floor((group.positive + GROUP_COMPANIES - 1 - round) / GROUP_COMPANIES);
      campaign.titles.forEach((title: string, n: number) => {
        const person = `${people.first[made % people.first.length]} ${people.last[(made * 7 + Math.floor(made / people.first.length) * 3) % people.last.length]}`;
        const contact = workflow.addContact({
          companyId: company.id, name: person, title, origin: "Sample data", emailVerified: true,
          email: `${person.toLowerCase().replace(/[^a-z]+/g, ".")}@${name.toLowerCase().replace(/[^a-z]+/g, "")}.example`,
          location: made % 5 === 4 ? companies[(i + 5) % companies.length][1] : location,
        });
        // Each company starts at a different person, so one role does not get all the replies.
        const place = (n + i) % campaign.titles.length;
        const kinds: T.OutcomeKind[] = place < positives ? POSITIVE_ENDS[made % POSITIVE_ENDS.length]! : (OTHER_ENDS[`${place}/${i % 4}`] ?? []);
        const body = messages[length].replaceAll("{company}", name);
        loadSequence(store, { contact, campaign, body, signalId, start: addWeekdays(start, n % 3), steps: kinds.length ? 1 + (made % 3) : 3, kinds });
        made++;
      });
    });
  }
}

const POSITIVE_ENDS: T.OutcomeKind[][] = [["interested", "meeting", "opportunity"], ["interested", "not interested"], ["interested", "meeting", "not interested"]];
/** The replies of people who did not say yes, by their place in the company and the group. Most people do not answer. */
const OTHER_ENDS: Record<string, T.OutcomeKind[]> = { "4/0": ["not interested"], "4/1": ["not interested"], "4/2": ["not interested"], "3/3": ["not interested"] };

function loadEvent(workflow: Workflow, company: T.Company, event: { title: string; text: string }, day: string): string {
  const { store } = workflow;
  const text = event.text.replace("{company}", company.name);
  workflow.addSource(company.id, { title: event.title, url: "", kind: "news", publishedOn: day, text });
  const evidence = evidenceFor(store, company.id, text);
  store.insert("statements", { companyId: company.id, topic: "Growth", text, status: "reported", evidence });
  return store.insert("signals", {
    companyId: company.id, title: event.title, summary: text, happenedOn: day, expiresOn: addDays(day, 120), departments: [], personaIds: [], evidence,
  }).id;
}
