import { type FILL_INS, PURPOSE, STARTERS, isUnwritten } from "../shared/touches.ts";
import type * as T from "../shared/types.ts";
import { approvalHash, numbersIn } from "./checks.ts";
import { personasOf } from "../shared/catalog.ts";
import { type Day, addWeekdays, onWeekday, today, weekdaysBetween } from "../shared/dates.ts";
import { Refused, type Store, newId } from "./db.ts";
import type { NewText } from "./engine.ts";
import { firstName } from "./names.ts";
import type { Workflow } from "./workflow.ts";

const COLLEAGUE_GAP = 2;

/** A message that can still change. */
export const isOpen = (m: T.Message) => m.status === "draft" || m.status === "approved";
const isRunning = (s: T.Sequence) => s.status === "active" || s.status === "paused";
export const planned = (campaign: T.Campaign) => campaign.touches.filter((t) => !t.removed);

// Campaigns and touches

export function createCampaign(store: Store, { name, offeringId, starter }: { name: string; offeringId: string; starter: string }): T.Campaign {
  store.get("offerings", offeringId);
  const steps = STARTERS.find((s) => s.id === starter)!.steps;
  return store.insert("campaigns", { name, offeringId, createdOn: today(), touches: steps.map((s) => ({ ...s, id: newId(), subject: "", body: "", removed: false })) });
}

export type TouchInput = Pick<T.Touch, "channel" | "day" | "purpose" | "subject" | "body">;

/** What a change did, so that the screen can say it. */
export interface Effect { changed: number; kept: number }

/** Adds a touch to the plan, and to each person who has not passed its day. */
export function addTouch(workflow: Workflow, campaignId: string, input: TouchInput): Effect {
  const { store } = workflow;
  const touch: T.Touch = { ...input, id: newId(), purpose: input.purpose || PURPOSE[input.channel], removed: false };
  if (!touch.purpose) throw new Refused("Write what this touch is.");
  return store.transaction(() => {
    saveTouches(store, campaignId, [...store.get("campaigns", campaignId).touches, touch]);
    const sequences = store.all("sequences", { campaignId }).filter((s) => isRunning(s) || isDone(workflow, s));
    let changed = 0;
    for (const s of sequences) {
      if (dayOf(s, touch) < today()) continue;
      if (s.status === "finished") store.update("sequences", s.id, { status: "active", statusReason: "" });
      insertMessage(workflow, store.get("campaigns", campaignId), s, touch);
      changed++;
    }
    return { changed, kept: sequences.length - changed };
  });
}

/** This person got every touch and did not answer. A new touch can continue the sequence. */
function isDone({ store }: Workflow, s: T.Sequence): boolean {
  if (s.status !== "finished" || store.get("contacts", s.contactId).optedOut) return false;
  return !store.all("sequences", { contactId: s.contactId }).some((x) => x.id !== s.id && isRunning(x))
    && store.all("messages", { sequenceId: s.id }).every((m) => store.all("outcomes", { messageId: m.id }).length === 0);
}

/**
 * Changes a touch. A new day moves each message that is not sent, except the ones with a date that a person set.
 * A new text replaces only drafts that nobody edited or approved.
 */
export function editTouch(workflow: Workflow, campaignId: string, touchId: string, patch: Partial<Omit<TouchInput, "channel">>): Effect {
  const { store } = workflow;
  const campaign = store.get("campaigns", campaignId);
  const old = touchIn(campaign, touchId);
  const touch = { ...old, ...patch };
  if (!touch.purpose) throw new Refused("Write what this touch is.");
  return store.transaction(() => {
    saveTouches(store, campaignId, campaign.touches.map((t) => (t.id === touchId ? touch : t)));
    const open = store.all("messages", { campaignId, touchId }).filter(isOpen);
    const effect: Effect = { changed: 0, kept: 0 };
    if (touch.day !== old.day) {
      const moving = open.filter((m) => !m.fixedDate);
      place(workflow, moving.map((m) => ({ message: m, day: dayOf(store.get("sequences", m.sequenceId!), touch) })));
      effect.changed = moving.length;
      effect.kept = open.length - moving.length;
    }
    const isNewText = touch.subject !== old.subject || touch.body !== old.body || (touch.channel === "other" && touch.purpose !== old.purpose);
    for (const m of isNewText ? open : []) {
      const isTask = touch.channel === "other";
      if (m.body !== m.originalBody || (m.status === "approved" && !isTask)) {
        effect.kept++;
        continue;
      }
      const text = ownText(workflow, store.get("campaigns", campaignId), store.get("sequences", m.sequenceId!), touch);
      store.update("messages", m.id, { ...text, purpose: touch.purpose, originalBody: text.body, writer: text.body ? "you" : "template", status: "draft", approvedHash: null });
      settle(workflow, m.id);
      effect.changed++;
    }
    for (const m of open) store.update("messages", m.id, { purpose: touch.purpose });
    return effect;
  });
}

/** Takes a touch out of the plan. Messages that are not sent disappear. Sent ones stay in the history. */
export function removeTouch(workflow: Workflow, campaignId: string, touchId: string): Effect {
  const { store } = workflow;
  const campaign = store.get("campaigns", campaignId);
  touchIn(campaign, touchId);
  return store.transaction(() => {
    const messages = store.all("messages", { campaignId, touchId });
    const gone = messages.filter((m) => m.status !== "sent" && m.status !== "sending");
    for (const m of gone) store.remove("messages", m.id);
    const isUsed = gone.length < messages.length;
    saveTouches(store, campaignId, isUsed ? campaign.touches.map((t) => (t.id === touchId ? { ...t, removed: true } : t)) : campaign.touches.filter((t) => t.id !== touchId));
    for (const id of new Set(gone.map((m) => m.sequenceId!))) if (store.all("messages", { sequenceId: id }).some((m) => m.status === "sent")) workflow.finishIfDone(id);
    return { changed: gone.filter(isOpen).length, kept: messages.length - gone.length };
  });
}

function touchIn(campaign: T.Campaign, touchId: string): T.Touch {
  const touch = planned(campaign).find((t) => t.id === touchId);
  if (!touch) throw new Refused("This touch is not in the campaign.");
  return touch;
}

/** Keeps the touches in the order of their days, and gives each message the new position of its touch. */
function saveTouches(store: Store, campaignId: string, touches: T.Touch[]): void {
  const sorted = touches.map((t, i) => ({ t, i })).sort((a, b) => a.t.day - b.t.day || a.i - b.i).map((x) => x.t);
  store.update("campaigns", campaignId, { touches: sorted });
  const steps = new Map(sorted.map((t, i) => [t.id, i + 1]));
  for (const m of store.all("messages", { campaignId })) {
    const step = steps.get(m.touchId ?? "");
    if (step && step !== m.step) store.update("messages", m.id, { step });
  }
}

// Dates

const dayOf = (s: T.Sequence, touch: Pick<T.Touch, "day">): Day => addWeekdays(s.startsOn, touch.day);

/** Gives messages new dates. All of them leave their old days first, so they do not fill the daily email limit for each other. */
export function place(workflow: Workflow, moves: { message: T.Message; day: Day }[]): void {
  const { store } = workflow;
  for (const { message } of moves) store.update("messages", message.id, { scheduledOn: "" });
  for (const { message, day } of moves) {
    const wanted = onWeekday(day < today() ? today() : day);
    store.update("messages", message.id, { scheduledOn: message.channel === "email" ? workflow.dayWithRoom(wanted) : wanted });
  }
}

/** The first day from the batch start on which no colleague starts too close. */
function freeStart(store: Store, campaignId: string, contactId: string, from: Day, exceptId = ""): Day {
  const { companyId } = store.get("contacts", contactId);
  const others = store.all("sequences", { campaignId }).filter((s) => s.id !== exceptId && isRunning(s) && store.get("contacts", s.contactId).companyId === companyId).map((s) => s.startsOn);
  let day = onWeekday(from);
  while (others.some((o) => Math.abs(weekdaysBetween(o, day)) < COLLEAGUE_GAP)) day = addWeekdays(day, 1);
  return day;
}

// Batches

export interface Candidate extends T.Ranked {
  /** What supports the choice: research on the company, or only the role. "other" means that the offering is not for this role. */
  basis: "research" | "role" | "other";
}

export function candidates(workflow: Workflow, campaignId: string): Candidate[] {
  const { store } = workflow;
  const campaign = store.get("campaigns", campaignId);
  const meant = new Set(personasOf(store.get("offerings", campaign.offeringId), store.all("personas"), store.all("industries")).map((p) => p.id));
  return workflow.rank(campaign).map((r) => ({ ...r, basis: r.match && r.match.madeBy !== "you" ? "research" : r.persona && meant.has(r.persona.id) ? "role" : "other" }));
}

export interface NewBatches {
  contactIds: string[];
  startsOn: Day;
  /** People in each batch. */
  size: number;
  /** Weekdays between the starts of two batches. */
  gap: number;
}

/** Divides people into batches, in the order of the list. The dates are planned at once. The texts come later. */
export function addBatches(workflow: Workflow, campaignId: string, { contactIds, startsOn, size, gap }: NewBatches): { batches: T.Batch[]; sequenceIds: string[]; skipped: { name: string; reason: string }[] } {
  const { store } = workflow;
  const campaign = store.get("campaigns", campaignId);
  if (planned(campaign).length === 0) throw new Refused("Add a touch to the campaign first.");
  if (startsOn < today()) throw new Refused("Choose today or a later date.");
  const people = new Map(workflow.rank(campaign).map((r) => [r.contact.id, r]));
  const limit = store.settings().peoplePerCompany;
  const running = store.all("sequences").filter(isRunning).map((s) => store.get("contacts", s.contactId).companyId);
  const skipped: { name: string; reason: string }[] = [];
  const chosen: T.Ranked[] = [];
  for (const id of new Set(contactIds)) {
    const r = people.get(id);
    if (!r) throw new Refused("One of these people is not in the list.");
    const isFull = running.filter((c) => c === r.company.id).length >= limit;
    const reason = r.hold ?? (isFull ? `Your limit is ${limit} people at one company at the same time` : null);
    if (reason) skipped.push({ name: r.contact.name, reason });
    else {
      chosen.push(r);
      running.push(r.company.id);
    }
  }
  return store.transaction(() => {
    const batches: T.Batch[] = [];
    const sequenceIds: string[] = [];
    for (let i = 0; i < chosen.length; i += size) {
      const batch = newBatch(store, campaignId, addWeekdays(startsOn, batches.length * gap));
      batches.push(batch);
      for (const r of chosen.slice(i, i + size)) sequenceIds.push(enroll(workflow, campaign, batch, r).id);
    }
    return { batches, sequenceIds, skipped };
  });
}

function newBatch(store: Store, campaignId: string, startsOn: Day): T.Batch {
  const last = Math.max(0, ...store.all("batches", { campaignId }).map((b) => Number(/^Batch (\d+)$/.exec(b.name)?.[1] ?? 0)));
  return store.insert("batches", { campaignId, name: `Batch ${last + 1}`, startsOn: onWeekday(startsOn) });
}

/** Adds one person, and writes the drafts. The person joins a batch that starts on the same day and has not started, if there is one. */
export async function addPerson(workflow: Workflow, campaignId: string, contactId: string, startOn?: Day): Promise<T.Sequence> {
  const { store } = workflow;
  const campaign = store.get("campaigns", campaignId);
  if (planned(campaign).length === 0) throw new Refused("Add a touch to the campaign first.");
  const person = workflow.rank(campaign).find((r) => r.contact.id === contactId);
  if (!person) throw new Refused("This person is not in the list.");
  if (person.hold) throw new Refused(`${person.contact.name} cannot be added: ${person.hold.toLowerCase()}.`);
  const start = onWeekday(startOn && startOn >= today() ? startOn : addWeekdays(today(), 1));
  const sequence = store.transaction(() => {
    const same = store.all("batches", { campaignId }).find((b) => b.startsOn === start && !hasStarted(store, b.id));
    return enroll(workflow, campaign, same ?? newBatch(store, campaignId, start), person);
  });
  await writeDrafts(workflow, sequence.id);
  return store.get("sequences", sequence.id);
}

/** Plans every touch for one person. */
export function enroll(workflow: Workflow, campaign: T.Campaign, batch: T.Batch, { contact, persona, match, offering, signal }: Pick<T.Ranked, "contact" | "persona" | "match" | "offering" | "signal">): T.Sequence {
  const { store } = workflow;
  if (!persona || !match || !offering) throw new Refused(`${contact.name} has no persona.`);
  // A person can choose somebody before there is research. The match then says that nothing supports it yet.
  const saved = store.find("matches", match.id) ?? store.insert("matches", { ...match, id: newId() });
  const sequence = store.insert("sequences", {
    campaignId: campaign.id, contactId: contact.id, matchId: saved.id, status: "active", statusReason: "", batchId: batch.id,
    startsOn: freeStart(store, campaign.id, contact.id, batch.startsOn),
    plan: { reason: signal?.title ?? (match.evidence.length ? "A need described in the company's own documents" : "Their role. There is no research on the company yet."), problem: match.problem, offering: offering.name, proof: "", ask: "" },
  });
  for (const touch of planned(campaign)) insertMessage(workflow, campaign, sequence, touch);
  return sequence;
}

function insertMessage(workflow: Workflow, campaign: T.Campaign, sequence: T.Sequence, touch: T.Touch): void {
  const { store } = workflow;
  const day = onWeekday(dayOf(sequence, touch));
  const text = ownText(workflow, campaign, sequence, touch);
  const { id } = store.insert("messages", {
    ...text, originalBody: text.body, campaignId: campaign.id, sequenceId: sequence.id, touchId: touch.id, step: campaign.touches.findIndex((t) => t.id === touch.id) + 1,
    channel: touch.channel, purpose: touch.purpose, checks: [], scheduledOn: touch.channel === "email" ? workflow.dayWithRoom(day) : day, fixedDate: false,
    status: "draft", approvedHash: null, sentOn: null, mailId: null, writer: text.body ? "you" : "template",
  });
  settle(workflow, id);
}

/** Checks a new text. A task has no text for a reader, so it needs no approval. */
function settle(workflow: Workflow, messageId: string): void {
  const message = workflow.recheck(messageId);
  if (message.channel === "other" && !message.checks.some((c) => c.level === "block") && workflow.store.get("sequences", message.sequenceId!).status === "active") workflow.approve(messageId);
}

/** The text that the person wrote for everybody, with the details of this person. It is empty if the planner must write it. */
function ownText({ store }: Workflow, campaign: T.Campaign, sequence: T.Sequence, touch: T.Touch): Pick<T.Message, "subject" | "body" | "claims"> {
  const body = touch.body.trim() || (touch.channel === "other" ? touch.purpose : "");
  if (!body) return { subject: "", body: "", claims: [] };
  const contact = store.get("contacts", sequence.contactId);
  const values: Record<(typeof FILL_INS)[number], string> = {
    "first name": firstName(contact.name), company: store.get("companies", contact.companyId).name, title: contact.title, "my name": firstName(store.settings().senderName),
  };
  // A fill-in with no value stays in the text, and then the message cannot be approved.
  const fill = (text: string) => text.replace(/\{([^}]*)\}/g, (all, key: string) => values[key.trim().toLowerCase() as keyof typeof values] || all);
  const numbers = numbersIn(body);
  const claims = store.get("offerings", campaign.offeringId).proof.filter((p) => numbersIn(p).some((n) => numbers.includes(n)))
    .map((p): T.Claim => ({ text: "Our earlier result", support: { kind: "proof", offeringId: campaign.offeringId, quote: p } }));
  return { subject: touch.channel === "email" ? fill(touch.subject) : "", body: fill(body), claims };
}

/** Writes the texts that are missing for one person. It returns how many it wrote. */
export async function writeDrafts(workflow: Workflow, sequenceId: string): Promise<number> {
  const { store, engine } = workflow;
  const sequence = store.get("sequences", sequenceId);
  if (!isRunning(sequence)) throw new Refused(`This sequence is ${sequence.status}.`);
  const messages = store.all("messages", { sequenceId }).sort((a, b) => a.step - b.step);
  const empty = messages.filter(isUnwritten);
  if (empty.length === 0) return 0;
  const campaign = store.get("campaigns", sequence.campaignId);
  const contact = store.get("contacts", sequence.contactId);
  const company = store.get("companies", contact.companyId);
  const match = store.get("matches", sequence.matchId);
  const signal = match.signalId ? store.find("signals", match.signalId) : null;
  const quoted = new Set([...match.evidence, ...(signal ? [signal.evidence] : [])].map((e) => e.passageId));
  const { plan, steps } = await engine.draft({
    contact, company, match, signal, persona: store.get("personas", match.personaId), offering: store.get("offerings", campaign.offeringId),
    passages: store.passagesOf(company.id).filter((p) => quoted.has(p.id)),
    settings: store.settings(),
    ...workflow.lessons(company.industryId),
    touches: empty.map((m) => campaign.touches.find((t) => t.id === m.touchId)!),
    campaign: planned(campaign),
    written: messages.filter((m) => m.body && m.status !== "cancelled").map(({ step, channel, body }) => ({ step, channel, body })),
  });
  return fillDrafts(workflow, sequenceId, empty.map((m) => m.touchId!), steps, engine.name === "claude" ? "claude" : "template", empty.length === messages.length ? plan : null);
}

/** Saves texts, but only where the message is still empty. A draft can take a long time, and the person can change the campaign meanwhile. */
export function fillDrafts(workflow: Workflow, sequenceId: string, touchIds: string[], steps: NewText[], writer: T.Writer, plan: T.Plan | null): number {
  const { store } = workflow;
  return store.transaction(() => {
    const open = store.all("messages", { sequenceId }).filter(isUnwritten);
    let count = 0;
    touchIds.forEach((touchId, i) => {
      const message = open.find((m) => m.touchId === touchId);
      const step = steps[i];
      if (!message || !step?.body.trim()) return;
      store.update("messages", message.id, { subject: message.channel === "email" ? step.subject : "", body: step.body, originalBody: step.body, claims: step.claims, writer });
      workflow.recheck(message.id);
      count++;
    });
    if (plan && count > 0) store.update("sequences", sequenceId, { plan });
    return count;
  });
}

const messagesOf = (store: Store, batchId: string) => store.all("sequences", { batchId }).flatMap((s) => store.all("messages", { sequenceId: s.id }));
export const hasStarted = (store: Store, batchId: string) => messagesOf(store, batchId).some((m) => m.status === "sent" || m.status === "sending");

/** Moves the start of a batch, and every touch with it. The days between touches stay the same. */
export function editBatch(workflow: Workflow, batchId: string, { name, startsOn }: { name?: string; startsOn?: Day }): T.Batch {
  const { store } = workflow;
  const batch = store.get("batches", batchId);
  if (startsOn && startsOn !== batch.startsOn) {
    if (startsOn < today()) throw new Refused("Choose today or a later date.");
    if (hasStarted(store, batchId)) throw new Refused(`${batch.name} has started, so its start date cannot change. Change the day of a touch, or pause the batch.`);
  }
  return store.transaction(() => {
    if (name) store.update("batches", batchId, { name });
    if (startsOn && startsOn !== batch.startsOn) {
      const start = onWeekday(startsOn);
      const running = store.all("sequences", { batchId }).filter(isRunning);
      const shift = weekdaysBetween(batch.startsOn, start);
      store.update("batches", batchId, { startsOn: start });
      for (const s of running) store.update("sequences", s.id, { startsOn: addWeekdays(s.startsOn, shift) });
      for (const s of running) store.update("sequences", s.id, { startsOn: freeStart(store, batch.campaignId, s.contactId, store.get("sequences", s.id).startsOn, s.id) });
      replan(workflow, running.map((s) => s.id));
    }
    return store.get("batches", batchId);
  });
}

/** Dates every open message again from the start of its sequence. */
function replan(workflow: Workflow, sequenceIds: string[]): void {
  const { store } = workflow;
  const moves = sequenceIds.flatMap((id) => {
    const s = store.get("sequences", id);
    const { touches } = store.get("campaigns", s.campaignId);
    return store.all("messages", { sequenceId: id }).filter(isOpen).map((message) => ({ message, day: dayOf(s, touches.find((t) => t.id === message.touchId)!) }));
  });
  for (const { message } of moves) store.update("messages", message.id, { fixedDate: false });
  place(workflow, moves.sort((a, b) => a.day.localeCompare(b.day)));
}

export function changeBatch(workflow: Workflow, batchId: string, action: "pause" | "resume" | "stop" | "remove"): void {
  const { store } = workflow;
  const batch = store.get("batches", batchId);
  const sequences = store.all("sequences", { batchId });
  if (action === "remove") {
    if (hasStarted(store, batchId)) throw new Refused(`${batch.name} has started. Stop it to cancel the touches that are left.`);
    store.transaction(() => {
      for (const s of sequences) {
        store.remove("sequences", s.id);
        const { madeBy } = store.get("matches", s.matchId);
        if (madeBy === "you" && store.all("sequences", { matchId: s.matchId }).length === 0) store.remove("matches", s.matchId);
      }
      store.remove("batches", batchId);
    });
    return;
  }
  const from = { pause: ["active"], resume: ["paused"], stop: ["active", "paused"] }[action];
  for (const s of sequences.filter((x) => from.includes(x.status))) workflow.setSequence(s.id, action);
}

/** Moves one person to another batch of the campaign. */
export function moveToBatch(workflow: Workflow, sequenceId: string, batchId: string): T.Sequence {
  const { store } = workflow;
  const sequence = store.get("sequences", sequenceId);
  const batch = store.get("batches", batchId);
  if (batch.campaignId !== sequence.campaignId) throw new Refused("Choose a batch from the same campaign.");
  if (!isRunning(sequence)) throw new Refused(`This sequence is ${sequence.status}.`);
  if (store.all("messages", { sequenceId }).some((m) => m.status === "sent" || m.status === "sending")) throw new Refused("This person already received a touch, so they stay in this batch.");
  const from = batch.startsOn < today() ? today() : batch.startsOn;
  return store.transaction(() => {
    store.update("sequences", sequenceId, { batchId, startsOn: freeStart(store, batch.campaignId, sequence.contactId, from, sequenceId) });
    replan(workflow, [sequenceId]);
    return store.get("sequences", sequenceId);
  });
}

// Upgrade

/**
 * Campaigns from before version 0.6 had four fixed steps and no batches. This makes a plan from the messages that exist.
 * No text, date or approval changes.
 */
export function upgradeCampaigns(store: Store): void {
  for (const campaign of store.all("campaigns").filter((c) => !c.touches)) {
    store.transaction(() => {
      const sequences = store.all("sequences", { campaignId: campaign.id }).map((s) => ({ s, messages: store.all("messages", { sequenceId: s.id }).sort((a, b) => a.step - b.step) }));
      const longest = sequences.reduce<T.Message[]>((best, x) => (x.messages.length > best.length ? x.messages : best), []);
      const dateOf = (m: T.Message) => m.sentOn ?? m.scheduledOn;
      // Every LinkedIn message was a connection note then.
      const channelOf = (m: T.Message) => (m.channel === "linkedin" ? "linkedin_invite" : m.channel) as T.Touch["channel"];
      const touches: T.Touch[] = longest.length === 0
        ? STARTERS[0]!.steps.map((s) => ({ ...s, id: newId(), subject: "", body: "", removed: false }))
        : longest.map((m) => ({ id: newId(), channel: channelOf(m), day: Math.max(0, weekdaysBetween(dateOf(longest[0]!), dateOf(m))), purpose: m.purpose, subject: "", body: "", removed: false }));
      touches.sort((a, b) => a.day - b.day);
      store.update("campaigns", campaign.id, { touches });
      if (sequences.length === 0) return;
      const starts = sequences.map(({ messages }) => (messages[0] ? dateOf(messages[0]) : campaign.createdOn));
      // People who started in the same month are one batch.
      const batches = new Map([...new Set(starts.map((day) => day.slice(0, 7)))].sort().map((month, i) => [
        month, store.insert("batches", { campaignId: campaign.id, name: `Batch ${i + 1}`, startsOn: starts.filter((day) => day.startsWith(month)).sort()[0]! }).id,
      ]));
      sequences.forEach(({ s, messages }, i) => {
        store.update("sequences", s.id, { batchId: batches.get(starts[i]!.slice(0, 7))!, startsOn: starts[i]! });
        messages.forEach((m, n) => {
          const next = { ...m, channel: channelOf(m) };
          store.update("messages", m.id, { touchId: touches[n]!.id, step: n + 1, channel: next.channel, approvedHash: sameApproval(store, s, m, next) });
        });
      });
    });
  }
}

/** The approval includes the channel. A valid approval gets the new channel, and an old one stays invalid. */
function sameApproval(store: Store, s: T.Sequence, before: T.Message, after: T.Message): string | null {
  if (!before.approvedHash || before.channel === after.channel) return before.approvedHash;
  const contact = store.get("contacts", s.contactId);
  const recipient = contact.linkedin || contact.name;
  const settings = store.settings();
  return before.approvedHash === approvalHash(before, recipient, settings) ? approvalHash(after, recipient, settings) : before.approvedHash;
}
