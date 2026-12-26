import { randomUUID } from "node:crypto";
import type * as T from "../shared/types.ts";
import { approvalHash, checkMessage, finalText } from "./checks.ts";
import { tidyPlace } from "../shared/places.ts";
import { POSITIVE, lessonsFrom } from "./analysis.ts";
import { type Day, addDays, addWeekdays, isDay, isWeekday, onWeekday, today } from "./dates.ts";
import { Refused, type Store } from "./db.ts";
import { isFor, leaves, personasOf } from "../shared/catalog.ts";
import { type CompanyContext, type DraftContext, type Engine, MAX_OFFERINGS_PER_PERSONA, type NewStep, STEP_DAYS } from "./engine.ts";
import { evidenceIsValid, toPassages } from "./evidence.ts";
import { type IncomingMail, type Mailbox, NotSent, isBounceSender, mailKind, withoutQuotedText } from "./mail.ts";
import { historyHold, holdReason, personaForTitle, score } from "./rank.ts";

const MAX_PASSAGES = 400;
const MAX_LESSONS = 4;
const MAX_REPLY_TEXT = 4000;
const DEFAULT_SIGNAL_DAYS = 90;

export class Workflow {
  readonly store: Store;
  readonly engine: Engine;

  constructor(store: Store, engine: Engine) {
    this.store = store;
    this.engine = engine;
  }

  // Research

  addSource(companyId: string, input: Pick<T.Source, "title" | "url" | "kind" | "publishedOn"> & { text: string }): T.Source {
    this.store.get("companies", companyId);
    const passages = toPassages(input.text);
    if (passages.length === 0) throw new Refused("The source has no text.");
    if (this.store.passagesOf(companyId).length + passages.length > MAX_PASSAGES) {
      throw new Refused("This company has too much source text. Remove a source, or paste only the relevant sections.");
    }
    const { text: _, ...source } = input;
    return this.store.transaction(() => {
      const saved = this.store.insert("sources", { ...source, companyId, retrievedOn: today() });
      passages.forEach((text, i) => this.store.insert("passages", { sourceId: saved.id, n: i + 1, text }));
      return saved;
    });
  }

  private companyContext(companyId: string): CompanyContext {
    const company = this.store.get("companies", companyId);
    return {
      company,
      industry: this.store.get("industries", company.industryId),
      personas: this.personasIn(company.industryId),
      sources: this.store.all("sources", { companyId }),
      passages: this.store.passagesOf(companyId),
    };
  }

  private personasIn = (industryId: string) => this.store.all("personas", { industryId, archived: false });

  /** The offerings for one industry. Each one gets the ids of all its personas there, so an engine does not need to know about kinds of role. */
  offeringsIn(industryId: string): T.Offering[] {
    const industries = this.store.all("industries");
    const personas = this.personasIn(industryId);
    return this.store.all("offerings", { archived: false }).filter((o) => isFor(o, industries, industryId))
      .map((o) => ({ ...o, personaIds: personasOf(o, personas, industries).map((p) => p.id) }));
  }

  /** Moves a company to another industry. Its matches are for personas of the old industry, so only the ones in a sequence stay. */
  moveCompany(companyId: string, industryId: string): void {
    const { store } = this;
    this.checkForCompany(industryId);
    const people = store.all("contacts", { companyId });
    const sequences = store.all("sequences").filter((s) => people.some((p) => p.id === s.contactId));
    if (sequences.some((s) => s.status === "active" || s.status === "paused")) throw new Refused("Finish or stop the open sequences at this company before you move it.");
    const used = new Set(sequences.map((s) => s.matchId));
    store.transaction(() => {
      store.update("companies", companyId, { industryId });
      for (const m of store.all("matches", { companyId })) if (!used.has(m.id)) store.remove("matches", m.id);
      for (const p of people) store.update("contacts", p.id, { personaId: personaForTitle(p.title, this.personasIn(industryId))?.id ?? null });
    });
  }

  /** A company belongs to an industry with nothing below it, so that its personas are clear. */
  checkForCompany(industryId: string): void {
    const industry = this.store.get("industries", industryId);
    if (!leaves(this.store.all("industries")).some((i) => i.id === industryId)) throw new Refused(`${industry.name} contains other industries. Choose one of them.`);
  }

  /** Replaces the profile, and the signals that no accepted match uses. `discarded` counts items that failed the quote check. */
  async research(companyId: string): Promise<{ statements: number; signals: number; discarded: number }> {
    const context = this.companyContext(companyId);
    if (context.passages.length === 0) throw new Refused("Add a source first.");
    const found = await this.engine.research(context);
    const passages = new Map(context.passages.map((p) => [p.id, p]));
    const personaIds = new Set(context.personas.map((p) => p.id));

    const statements = found.statements.filter((s) => evidenceIsValid(s.evidence, passages));
    const signals = found.signals.filter(
      (s) =>
        evidenceIsValid(s.evidence, passages) &&
        isDay(s.happenedOn) && isDay(s.expiresOn) && s.happenedOn <= today() && s.expiresOn > s.happenedOn,
    );
    this.store.transaction(() => {
      for (const s of this.store.all("statements", { companyId })) this.store.remove("statements", s.id);
      // An accepted match keeps its signal, so the reason to write does not disappear after new research.
      const inUse = new Set(this.store.all("matches", { companyId, status: "accepted" }).map((m) => m.signalId));
      const keptQuotes = new Set<string>();
      for (const s of this.store.all("signals", { companyId })) {
        if (inUse.has(s.id)) keptQuotes.add(s.evidence.quote);
        else this.store.remove("signals", s.id);
      }
      for (const s of statements) this.store.insert("statements", { ...s, companyId });
      for (const s of signals.filter((s) => !keptQuotes.has(s.evidence.quote))) {
        this.store.insert("signals", { ...s, companyId, personaIds: s.personaIds.filter((id) => personaIds.has(id)) });
      }
    });
    return {
      statements: statements.length,
      signals: signals.length,
      discarded: found.statements.length + found.signals.length - statements.length - signals.length,
    };
  }

  /** Proposes new matches, and counts the ones that need a decision. It keeps matches that a person accepted or that a sequence uses. */
  async match(companyId: string): Promise<{ matches: number; discarded: number }> {
    const context = this.companyContext(companyId);
    if (context.passages.length === 0) throw new Refused("Add a source first.");
    const offerings = this.offeringsIn(context.industry.id);
    const signals = this.store.all("signals", { companyId });
    const statements = this.store.all("statements", { companyId });
    const proposals = await this.engine.match({ ...context, offerings, signals, statements });

    const passages = new Map(context.passages.map((p) => [p.id, p]));
    const known = {
      personas: new Set(context.personas.map((p) => p.id)),
      offerings: new Set(offerings.map((o) => o.id)),
      signals: new Set(signals.map((s) => s.id)),
    };
    let discarded = 0;
    const valid = proposals.flatMap((proposal) => {
      const evidence = proposal.evidence.filter((e) => evidenceIsValid(e, passages));
      const isKnown = known.personas.has(proposal.personaId) && (proposal.offeringId === null || known.offerings.has(proposal.offeringId));
      // An offering needs at least one valid quote. "No good match" does not.
      if (!isKnown || (proposal.offeringId !== null && evidence.length === 0)) {
        discarded++;
        return [];
      }
      const signalId = proposal.signalId && known.signals.has(proposal.signalId) ? proposal.signalId : null;
      return [{ ...proposal, evidence, signalId, fit: Math.min(5, Math.max(1, Math.round(proposal.fit))) }];
    });

    return this.store.transaction(() => {
      const used = new Set(this.store.all("sequences").map((s) => s.matchId));
      const kept: T.Match[] = [];
      for (const old of this.store.all("matches", { companyId })) {
        if (old.status === "accepted" || used.has(old.id)) kept.push(old);
        else this.store.remove("matches", old.id);
      }
      let added = 0;
      for (const match of valid) {
        const sameRole = kept.filter((m) => m.personaId === match.personaId);
        if (sameRole.some((m) => m.offeringId === match.offeringId) || sameRole.length >= MAX_OFFERINGS_PER_PERSONA) continue;
        kept.push(this.store.insert("matches", { ...match, companyId, status: "proposed" }));
        if (match.offeringId) added++;
      }
      return { matches: added, discarded };
    });
  }

  /** Current events that no accepted or proposed offering answers. */
  unmetSignals(companyId?: string): T.Signal[] {
    const linked = new Set(
      this.store.all("matches").filter((m) => m.offeringId && m.status !== "rejected").map((m) => m.signalId),
    );
    return this.store
      .all("signals", companyId ? { companyId } : {})
      .filter((s) => !linked.has(s.id) && s.expiresOn > today());
  }

  // People

  addContact(input: Partial<T.Contact> & Pick<T.Contact, "companyId" | "name" | "title">): T.Contact {
    const company = this.store.get("companies", input.companyId);
    const email = (input.email ?? "").trim().toLowerCase();
    const twin = this.store
      .all("contacts", { companyId: company.id })
      .find((c) => (email && c.email.toLowerCase() === email) || c.name.toLowerCase() === input.name.trim().toLowerCase());
    if (twin) throw new Refused(`${twin.name} is already in the list for ${company.name}.`);
    const persona = personaForTitle(input.title, this.personasIn(company.industryId));
    return this.store.insert("contacts", {
      companyId: company.id,
      name: input.name.trim(),
      title: input.title.trim(),
      personaId: input.personaId ?? persona?.id ?? null,
      email,
      emailVerified: input.emailVerified ?? false,
      linkedin: input.linkedin ?? "",
      location: tidyPlace(input.location ?? ""),
      relationship: input.relationship ?? "none",
      origin: input.origin ?? "added by hand",
      optedOut: input.optedOut ?? false,
      lastContactedOn: input.lastContactedOn ?? null,
      notes: input.notes ?? "",
    });
  }

  rank(): T.Ranked[] {
    const { store } = this;
    const settings = store.settings();
    const byId = <R extends { id: string }>(rows: R[]) => new Map(rows.map((r) => [r.id, r]));
    const companies = byId(store.all("companies"));
    const personas = byId(store.all("personas"));
    const offerings = byId(store.all("offerings"));
    const signals = byId(store.all("signals"));
    const contacts = store.all("contacts");
    const matches = store.all("matches");
    const companyOf = new Map(contacts.map((c) => [c.id, c.companyId]));
    const open = store.all("sequences").filter((s) => s.status === "active" || s.status === "paused");
    const sequences = store.all("sequences");
    const outcomes = store.all("outcomes");
    const openContacts = new Set(open.map((s) => s.contactId));

    return contacts
      .map((contact): T.Ranked => {
        const persona = contact.personaId ? (personas.get(contact.personaId) ?? null) : null;
        const match = bestMatch(matches.filter((m) => m.companyId === contact.companyId && m.personaId === contact.personaId));
        const signal = match?.signalId ? (signals.get(match.signalId) ?? null) : null;
        return {
          contact,
          company: companies.get(contact.companyId)!,
          persona,
          match,
          offering: match?.offeringId ? (offerings.get(match.offeringId) ?? null) : null,
          signal,
          ...score({ contact, persona, match, signal, weights: settings.weights, today: today() }),
          hold: holdReason({
            contact,
            match,
            hasOpenSequence: openContacts.has(contact.id),
            history: historyHold({
              contact,
              outcomes: outcomes.filter((o) => o.contactId === contact.id),
              matchWasUsed: sequences.some((s) => s.contactId === contact.id && s.matchId === match?.id),
              hasNewReason: signal !== null && contact.lastContactedOn !== null && signal.happenedOn > contact.lastContactedOn && signal.expiresOn > today(),
              today: today(),
            }),
            openAtCompany: open.filter((s) => companyOf.get(s.contactId) === contact.companyId).length,
            settings,
            today: today(),
          }),
        };
      })
      .sort((a, b) => Number(a.hold !== null) - Number(b.hold !== null) || b.score - a.score || a.contact.name.localeCompare(b.contact.name));
  }

  // Campaigns

  /** Writes a sequence for one person. The start date moves later for each colleague, so they are not all contacted on one day. */
  async addPerson(campaignId: string, contactId: string, startOn?: Day): Promise<T.Sequence> {
    const campaign = this.store.get("campaigns", campaignId);
    const person = () => this.rankedFor(contactId, campaign);
    const before = person();
    const { contact, company, persona, match, offering, signal } = before;
    if (before.hold) throw new Refused(`${contact.name} cannot be added: ${before.hold.toLowerCase()}.`);
    if (!persona || !match || !offering) throw new Refused(`${contact.name} has no accepted match for this offering.`);

    const quoted = new Set([...match.evidence, ...(signal ? [signal.evidence] : [])].map((e) => e.passageId));
    const { plan, steps } = await this.engine.draft({
      contact, company, persona, match, offering, signal,
      passages: this.store.passagesOf(company.id).filter((p) => quoted.has(p.id)),
      settings: this.store.settings(),
      ...this.lessons(company.industryId),
    });
    // The draft can take a long time. Check again that nothing changed while it was written.
    const after = person();
    if (after.hold) throw new Refused(`${contact.name} cannot be added: ${after.hold.toLowerCase()}.`);

    const colleagues = this.store.all("sequences", { campaignId }).filter((s) => this.store.get("contacts", s.contactId).companyId === company.id).length;
    const start = addWeekdays(startOn && startOn > today() ? startOn : addWeekdays(today(), 1), colleagues * 2);
    return this.saveSequence({ campaignId, contactId, matchId: match.id, plan, steps, start, writer: this.engine.name === "claude" ? "claude" : "template" });
  }

  /** What the person changed in earlier drafts, which messages worked, and which patterns are clear. New drafts can use all three. */
  lessons(industryId: string): Pick<DraftContext, "edits" | "worked" | "patterns"> {
    const sent = this.store.all("messages", { status: "sent" }).filter((m) => m.channel === "email" && m.originalBody).reverse();
    const positive = new Set(this.store.all("outcomes").filter((o) => POSITIVE.includes(o.kind)).map((o) => o.messageId));
    const industryOf = (contactId: string) => this.store.get("industries", this.store.get("companies", this.store.get("contacts", contactId).companyId).industryId);
    const worked = sent.filter((m) => positive.has(m.id) && m.sequenceId)
      .map((m) => ({ body: m.body, industry: industryOf(this.store.get("sequences", m.sequenceId!).contactId) }));
    return {
      edits: sent.filter((m) => m.body !== m.originalBody).slice(0, MAX_LESSONS).map((m) => ({ before: m.originalBody, after: m.body })),
      // The sort keeps the order of messages in the same group, so the newest are first in each.
      worked: worked.sort((a, b) => Number(b.industry.id === industryId) - Number(a.industry.id === industryId)).slice(0, MAX_LESSONS)
        .map(({ body, industry }) => ({ industry: industry.name, body })),
      patterns: lessonsFrom(this.store).found.filter((l) => l.industryIds.includes(industryId) || l.kind === "shared").map((l) => l.text),
    };
  }

  /** A campaign has one offering, so a person needs an accepted match for that offering. */
  private rankedFor(contactId: string, campaign: T.Campaign): T.Ranked {
    const ranked = this.rank().find((r) => r.contact.id === contactId);
    if (!ranked) throw new Refused("This person is not in the list.");
    const { contact } = ranked;
    const match = this.store
      .all("matches", { companyId: contact.companyId, offeringId: campaign.offeringId, status: "accepted" })
      .find((m) => m.personaId === contact.personaId);
    if (!match) return { ...ranked, match: null, hold: ranked.hold ?? "No accepted match for this campaign's offering" };
    return {
      ...ranked,
      match,
      offering: this.store.get("offerings", campaign.offeringId),
      signal: match.signalId ? this.store.find("signals", match.signalId) : null,
    };
  }

  saveSequence(input: { campaignId: string; contactId: string; matchId: string; plan: T.Plan; steps: NewStep[]; start: Day; writer: T.Writer }): T.Sequence {
    const sequence = this.store.transaction(() => {
      const saved = this.store.insert("sequences", {
        campaignId: input.campaignId, contactId: input.contactId, matchId: input.matchId, plan: input.plan, status: "active", statusReason: "",
      });
      input.steps.forEach((step, i) => {
        const day = addWeekdays(input.start, STEP_DAYS[i] ?? i * 4);
        this.store.insert("messages", {
          ...step,
          campaignId: input.campaignId,
          sequenceId: saved.id,
          step: i + 1,
          checks: [],
          scheduledOn: step.channel === "email" ? this.dayWithRoom(day) : day,
          status: "draft",
          approvedHash: null,
          sentOn: null,
          mailId: null,
          originalBody: step.body,
          writer: input.writer,
        });
      });
      return saved;
    });
    for (const message of this.store.all("messages", { sequenceId: sequence.id })) this.recheck(message.id);
    return sequence;
  }

  private dayWithRoom(day: Day): Day {
    const limit = Math.max(1, this.store.settings().emailsPerDay);
    let result = onWeekday(day);
    while (this.emailsOn(result) >= limit) result = addWeekdays(result, 1);
    return result;
  }

  private emailsOn(day: Day, exceptId = ""): number {
    return this.store
      .all("messages", { scheduledOn: day, channel: "email" })
      .filter((m) => m.status !== "cancelled" && m.id !== exceptId).length;
  }

  /** The industries of the people in the campaign, or of the offering if nobody is in it yet. The most frequent is first. */
  industriesOf(campaign: T.Campaign): string[] {
    const people = this.store.all("sequences", { campaignId: campaign.id }).map((s) => this.store.get("companies", this.store.get("contacts", s.contactId).companyId).industryId);
    const personas = this.store.all("personas");
    const ids = people.length ? people : personasOf(this.store.get("offerings", campaign.offeringId), personas, this.store.all("industries")).map((p) => p.industryId);
    const counts = [...Map.groupBy(ids, (id) => id)].sort(([, a], [, b]) => b.length - a.length);
    return counts.length ? counts.map(([id]) => id) : [personas[0]!.industryId];
  }

  async addPost(campaignId: string): Promise<T.Message> {
    const campaign = this.store.get("campaigns", campaignId);
    const industry = this.store.get("industries", this.industriesOf(campaign)[0]!);
    const personas = this.personasIn(industry.id);
    const saved = this.store.get("offerings", campaign.offeringId);
    const offering = { ...saved, personaIds: personasOf(saved, personas, this.store.all("industries")).map((p) => p.id) };
    const step = await this.engine.post({ offering, industry, personas, settings: this.store.settings() });
    return this.savePost(campaignId, step, addWeekdays(today(), 1), this.engine.name === "claude" ? "claude" : "template");
  }

  savePost(campaignId: string, step: NewStep, scheduledOn: Day, writer: T.Writer): T.Message {
    const saved = this.store.insert("messages", {
      ...step, campaignId, sequenceId: null, step: 0, checks: [], scheduledOn, status: "draft", approvedHash: null, sentOn: null, mailId: null, originalBody: step.body, writer,
    });
    return this.recheck(saved.id);
  }

  // Review

  recheck(messageId: string): T.Message {
    const message = this.store.get("messages", messageId);
    const others = this.store
      .all("messages", { campaignId: message.campaignId, step: message.step })
      .filter((m) => m.id !== message.id && m.status !== "cancelled")
      .map((m) => m.body);
    const passages = new Map(this.store.all("passages").map((p) => [p.id, p]));
    const offerings = new Map(this.store.all("offerings").map((o) => [o.id, o]));
    return this.store.update("messages", messageId, { checks: checkMessage({ message, passages, offerings, others }) });
  }

  /** A change to the text removes the approval. A change to the date does not. */
  editMessage(messageId: string, patch: { subject?: string; body?: string; scheduledOn?: Day; claims?: T.Claim[] }): T.Message {
    const message = this.store.get("messages", messageId);
    if (message.status !== "draft" && message.status !== "approved") throw new Refused(`A ${message.status} message cannot be changed.`);
    const { scheduledOn, ...text } = patch;
    if (scheduledOn !== undefined) {
      if (!isDay(scheduledOn)) throw new Refused("The date is not valid.");
      if (scheduledOn < today()) throw new Refused("Choose today or a later date.");
      if (!isWeekday(scheduledOn)) throw new Refused("Choose a weekday.");
      const limit = this.store.settings().emailsPerDay;
      if (message.channel === "email" && this.emailsOn(scheduledOn, messageId) >= limit) throw new Refused(`That day already has ${limit} emails.`);
      this.store.update("messages", messageId, { scheduledOn });
    }
    const changed = (Object.keys(text) as (keyof typeof text)[]).some(
      (key) => text[key] !== undefined && JSON.stringify(text[key]) !== JSON.stringify(message[key]),
    );
    if (changed) this.store.update("messages", messageId, { ...text, status: "draft", approvedHash: null, writer: "you" });
    return this.recheck(messageId);
  }

  approve(messageId: string): T.Message {
    const message = this.recheck(messageId);
    if (message.status !== "draft") throw new Refused(`This message is already ${message.status}.`);
    const settings = this.store.settings();
    const blocked = message.checks.find((c) => c.level === "block");
    if (blocked) throw new Refused(`${blocked.rule}: ${blocked.detail}`);
    if (message.channel === "email" && !settings.postalAddress.trim()) {
      throw new Refused("Add your postal address in Setup first. US law requires it in commercial email.");
    }
    this.refuseIfStopped(message);
    return this.store.update("messages", messageId, {
      status: "approved",
      approvedHash: approvalHash(message, this.recipient(message), settings),
    });
  }

  /** Refuses a message unless a person approved this exact text for this exact recipient, and nothing stopped it since. */
  private readyToSend(messageId: string): T.Message {
    const message = this.store.get("messages", messageId);
    if (message.status !== "approved") throw new Refused("Approve the message before you send it.");
    if (message.approvedHash !== approvalHash(message, this.recipient(message), this.store.settings())) {
      this.store.update("messages", messageId, { status: "draft", approvedHash: null });
      throw new Refused("The text or the recipient changed after approval. Review the message again.");
    }
    this.refuseIfStopped(message);
    return message;
  }

  /** The person sent the message without the planner, and records it here. */
  markSent(messageId: string): T.Message {
    return this.recordSent(this.readyToSend(messageId), null);
  }

  private recordSent(message: T.Message, mailId: string | null): T.Message {
    const sent = this.store.update("messages", message.id, { status: "sent", sentOn: today(), ...(mailId ? { mailId } : {}) });
    if (message.sequenceId) {
      const sequence = this.store.get("sequences", message.sequenceId);
      this.store.update("contacts", sequence.contactId, { lastContactedOn: today() });
      this.finishIfDone(sequence.id);
    }
    return sent;
  }

  /**
   * Sends one approved email. The status changes to "sending" first, so a second click or a restart cannot send it twice.
   * If the result is not certain, the status stays "sending" and the person decides.
   */
  async send(messageId: string, mailbox: Mailbox): Promise<T.Message> {
    const message = this.readyToSend(messageId);
    if (message.channel !== "email" || !message.sequenceId) throw new Refused("Only an email can be sent from here.");
    const settings = this.store.settings();
    const sentToday = this.store.all("messages", { channel: "email", sentOn: today() }).length;
    if (sentToday >= settings.emailsPerDay) throw new Refused(`${sentToday} emails were sent today. That is your daily limit.`);
    const mailId = `<${randomUUID()}@${mailbox.address.split("@")[1]}>`;
    this.store.update("messages", messageId, { status: "sending", mailId });
    try {
      await mailbox.send({
        mailId,
        fromName: settings.senderName,
        to: this.recipient(message),
        subject: message.subject,
        text: finalText(message, settings),
      });
    } catch (error) {
      if (error instanceof NotSent) {
        // An opt-out or a stop can arrive during the attempt. Then the message must not go back to approved.
        const isOpen = this.store.get("sequences", message.sequenceId).status === "active";
        this.store.update("messages", messageId, isOpen ? { status: "approved", mailId: null } : { status: "cancelled", mailId: null, approvedHash: null });
        throw new Refused(`The email was not sent. ${error.message}`);
      }
      throw new Refused("The connection broke during sending. Look in your Sent folder, then say if the email was sent.");
    }
    return this.recordSent(message, mailId);
  }

  /** The person looked in the Sent folder after an interrupted attempt. */
  settleSending(messageId: string, wasSent: boolean): T.Message {
    const message = this.store.get("messages", messageId);
    if (message.status !== "sending") throw new Refused(`This message is ${message.status}.`);
    if (wasSent) return this.recordSent(message, null);
    return this.store.update("messages", messageId, { status: "draft", approvedHash: null, mailId: null });
  }

  /** Records new mail from the inbox. It returns how many messages were about a sequence. */
  receive(mails: IncomingMail[]): number {
    let count = 0;
    for (const mail of mails) if (!this.store.find("replies", mail.id) && this.receiveOne(mail)) count++;
    return count;
  }

  private receiveOne(mail: IncomingMail): boolean {
    const message = this.messageFor(mail);
    if (!message?.sequenceId) return false;
    const contact = this.store.get("contacts", this.store.get("sequences", message.sequenceId).contactId);
    const kind = mailKind(mail);
    const text = withoutQuotedText(mail.text).slice(0, MAX_REPLY_TEXT);
    this.store.transaction(() => {
      this.store.insert("replies", { id: mail.id, messageId: message.id, contactId: contact.id, receivedOn: mail.receivedOn, kind, subject: mail.subject, text, handled: kind !== "reply" });
      if (kind === "opt-out" || kind === "bounce") this.saveOutcome(message, contact, kind, "Found in the inbox", mail.receivedOn);
      if (kind === "reply") this.stopAfterReply(message.sequenceId!, contact, "Replied. Read the reply and record what it means.");
    });
    return true;
  }

  /** Uses the Message-ID in the reply. If a mail program removed it, uses the sender's address. */
  private messageFor(mail: IncomingMail): T.Message | null {
    const sent = this.store.all("messages", { channel: "email" }).filter((m) => (m.status === "sent" || m.status === "sending") && m.sequenceId);
    const byId = sent.find((m) => m.mailId && (mail.references.includes(m.mailId) || (isBounceSender(mail.from) && mail.text.includes(m.mailId))));
    if (byId) return byId;
    const contact = this.store.all("contacts").find((c) => c.email && c.email.toLowerCase() === mail.from.toLowerCase());
    if (!contact) return null;
    const sequences = new Set(this.store.all("sequences", { contactId: contact.id }).map((s) => s.id));
    return sent.filter((m) => sequences.has(m.sequenceId!) && m.sentOn && m.sentOn <= mail.receivedOn).at(-1) ?? null;
  }

  private stopAfterReply(sequenceId: string, contact: T.Contact, reason: string): void {
    // If the sequence stopped earlier, the colleagues were paused then, and the person may have continued them since.
    const wasOpen = this.store.get("sequences", sequenceId).status !== "stopped";
    this.stop(sequenceId, reason);
    if (wasOpen) this.pauseColleagues(contact);
  }

  private refuseIfStopped(message: T.Message): void {
    if (!message.sequenceId) return;
    const sequence = this.store.get("sequences", message.sequenceId);
    const contact = this.store.get("contacts", sequence.contactId);
    if (contact.optedOut) throw new Refused(`${contact.name} opted out.`);
    if (sequence.status !== "active") throw new Refused(`This sequence is ${sequence.status}. ${sequence.statusReason}`.trim());
    if (message.channel === "email" && !contact.email) throw new Refused(`${contact.name} has no email address.`);
  }

  private recipient(message: T.Message): string {
    if (!message.sequenceId) return "";
    const contact = this.store.get("contacts", this.store.get("sequences", message.sequenceId).contactId);
    return message.channel === "email" ? contact.email : contact.linkedin || contact.name;
  }

  private finishIfDone(sequenceId: string): void {
    if (this.store.get("sequences", sequenceId).status !== "active") return;
    const waiting = this.store.all("messages", { sequenceId }).some((m) => m.status === "draft" || m.status === "approved");
    if (!waiting) this.store.update("sequences", sequenceId, { status: "finished", statusReason: "All steps are done" });
  }

  textToSend(message: T.Message): string {
    return finalText(message, this.store.settings());
  }

  // News

  /** Turns a finding into a source and a dated signal, and links it to the matches that the person chose. */
  useFinding(findingId: string, matchIds: string[]): T.Signal {
    const finding = this.store.get("findings", findingId);
    if (finding.status === "used") throw new Refused("This item is already in use.");
    const company = this.store.get("companies", finding.companyId);
    const matches = matchIds.map((id) => this.store.get("matches", id));
    if (matches.some((m) => m.companyId !== company.id || m.status !== "accepted")) throw new Refused("Choose accepted matches at this company.");
    const event = this.store.get("industries", company.industryId).events.find((e) => e.name === finding.event);
    const source = this.addSource(company.id, {
      title: finding.title, url: finding.url, kind: finding.kind, publishedOn: finding.publishedOn, text: finding.title,
    });
    const passage = this.store.all("passages", { sourceId: source.id })[0]!;
    return this.store.transaction(() => {
      const signal = this.store.insert("signals", {
        companyId: company.id,
        title: finding.title,
        summary: `From ${finding.publisher}. Only the headline is saved. Read the article before you write about it.`,
        happenedOn: finding.publishedOn,
        expiresOn: addDays(finding.publishedOn, event?.lastsDays ?? DEFAULT_SIGNAL_DAYS),
        departments: event?.departments ?? [],
        personaIds: [...new Set([...(event?.personaIds ?? []), ...matches.map((m) => m.personaId)])],
        evidence: { passageId: passage.id, quote: finding.title },
      });
      for (const m of matches) this.store.update("matches", m.id, { signalId: signal.id });
      this.store.update("findings", findingId, { status: "used" });
      return signal;
    });
  }

  // Outcomes

  recordOutcome(messageId: string, kind: T.OutcomeKind, note = "", happenedOn: Day = today()): T.Outcome {
    const message = this.store.get("messages", messageId);
    if (message.status !== "sent" || !message.sequenceId) throw new Refused("Record an outcome on a sent message.");
    const contact = this.store.get("contacts", this.store.get("sequences", message.sequenceId).contactId);
    return this.store.transaction(() => {
      for (const reply of this.store.all("replies", { contactId: contact.id, handled: false })) this.store.update("replies", reply.id, { handled: true });
      return this.saveOutcome(message, contact, kind, note, happenedOn);
    });
  }

  private saveOutcome(message: T.Message, contact: T.Contact, kind: T.OutcomeKind, note: string, happenedOn: Day): T.Outcome {
    const outcome = this.store.insert("outcomes", { messageId: message.id, contactId: contact.id, kind, happenedOn, note });
    if (kind === "opt-out") {
      this.optOut(contact.id);
    } else if (kind === "bounce") {
      this.stop(message.sequenceId!, STOP_REASONS[kind]);
      this.store.update("contacts", contact.id, { emailVerified: false });
    } else {
      this.stopAfterReply(message.sequenceId!, contact, STOP_REASONS[kind]);
    }
    return outcome;
  }

  /** Stops all contact with a person at once, in every campaign. */
  optOut(contactId: string): void {
    this.store.update("contacts", contactId, { optedOut: true });
    for (const s of this.store.all("sequences", { contactId })) {
      if (s.status === "active" || s.status === "paused") this.stop(s.id, "Opted out");
    }
  }

  private stop(sequenceId: string, reason: string): void {
    this.store.update("sequences", sequenceId, { status: "stopped", statusReason: reason });
    for (const m of this.store.all("messages", { sequenceId })) {
      if (m.status === "draft" || m.status === "approved") this.store.update("messages", m.id, { status: "cancelled", approvedHash: null });
    }
  }

  private pauseColleagues(contact: T.Contact): void {
    for (const colleague of this.store.all("contacts", { companyId: contact.companyId })) {
      if (colleague.id === contact.id) continue;
      for (const s of this.store.all("sequences", { contactId: colleague.id, status: "active" })) {
        this.store.update("sequences", s.id, { status: "paused", statusReason: `${contact.name} replied. Decide if you still want to write to colleagues.` });
      }
    }
  }

  setSequence(sequenceId: string, action: "resume" | "pause" | "stop"): T.Sequence {
    const sequence = this.store.get("sequences", sequenceId);
    if (sequence.status === "stopped" || sequence.status === "finished") throw new Refused(`This sequence is ${sequence.status}.`);
    if (action === "stop") this.stop(sequenceId, "You stopped it");
    else if (action === "pause") this.store.update("sequences", sequenceId, { status: "paused", statusReason: "You paused it" });
    else {
      this.store.update("sequences", sequenceId, { status: "active", statusReason: "" });
      this.moveLateSteps(sequenceId);
    }
    return this.store.get("sequences", sequenceId);
  }

  /** After a pause, moves the unsent steps so that the first one is not in the past. Gaps between steps stay the same. */
  private moveLateSteps(sequenceId: string): void {
    const waiting = this.store.all("messages", { sequenceId }).filter((m) => m.status === "draft" || m.status === "approved");
    const first = waiting[0];
    if (!first || first.scheduledOn >= today()) return;
    const start = addWeekdays(today(), 1);
    for (const m of waiting) {
      const day = addWeekdays(start, (STEP_DAYS[m.step - 1] ?? 0) - (STEP_DAYS[first.step - 1] ?? 0));
      this.store.update("messages", m.id, { scheduledOn: m.channel === "email" ? this.dayWithRoom(day) : day });
    }
  }
}

const STOP_REASONS: Record<Exclude<T.OutcomeKind, "opt-out">, string> = {
  interested: "Replied: interested",
  later: "Replied: later",
  "wrong person": "Replied: wrong person",
  "not interested": "Replied: not interested",
  bounce: "Email address did not work",
  meeting: "Meeting booked",
  opportunity: "Opportunity opened",
};

function bestMatch(matches: T.Match[]): T.Match | null {
  const order = { accepted: 0, proposed: 1, rejected: 2 };
  return (
    matches
      .filter((m) => m.status !== "rejected")
      .sort((a, b) => Number(a.offeringId === null) - Number(b.offeringId === null) || order[a.status] - order[b.status] || b.fit - a.fit)[0] ?? null
  );
}
