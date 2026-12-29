import { beforeEach, describe, expect, it } from "vitest";
import { addBatches, addTouch, candidates, changeBatch, createCampaign, editBatch, editTouch, moveToBatch, planned, removeTouch, upgradeCampaigns, writeDrafts } from "../src/server/campaigns.ts";
import { calendarItems, toCalendarFile } from "../src/server/ics.ts";
import type { Store } from "../src/server/db.ts";
import type { Workflow } from "../src/server/workflow.ts";
import { addWeekdays, today, weekdaysBetween } from "../src/shared/dates.ts";
import { isUnwritten } from "../src/shared/touches.ts";
import type * as T from "../src/shared/types.ts";
import { sample } from "./helpers.ts";

let workflow: Workflow;
let store: Store;
let campaign: T.Campaign;
const START = addWeekdays(today(), 3);
const text = { subject: "", body: "", purpose: "" };

beforeEach(() => {
  ({ store, workflow } = sample());
  campaign = createCampaign(store, { name: "Test", offeringId: "access-redesign", starter: "mixed" });
});

/** People at different companies, so that no limit applies. */
const people = (count: number) => {
  for (let i = 0; i < count; i++) {
    const company = store.insert("companies", { name: `Test Hospital ${i}`, domain: "", cik: "", about: "", location: "", industryId: "healthcare-providers", isSample: false });
    workflow.addContact({ companyId: company.id, name: `Pat Number${i}`, title: "VP of Patient Access", email: `pat${i}@test${i}.example`, linkedin: "" });
  }
  return store.all("contacts").filter((c) => c.name.startsWith("Pat Number")).map((c) => c.id);
};
const join = (count: number, size = count, gap = 5) => addBatches(workflow, campaign.id, { contactIds: people(count), startsOn: START, size, gap });
const messages = (sequenceId: string) => store.all("messages", { sequenceId }).sort((a, b) => a.step - b.step);
const touches = () => planned(store.get("campaigns", campaign.id));
/** Approves and records the touches up to a position, as if the days had passed. */
const sendFirst = (sequenceId: string, count = 1) => {
  for (const m of messages(sequenceId).slice(0, count)) {
    if (store.get("messages", m.id).status === "draft") workflow.approve(m.id);
    workflow.markSent(m.id);
  }
};

describe("batches", () => {
  it("divides people into batches and plans every touch at once", () => {
    const { batches, sequenceIds, skipped } = join(5, 2, 5);
    expect(skipped).toEqual([]);
    expect(batches.map((b) => b.startsOn)).toEqual([START, addWeekdays(START, 5), addWeekdays(START, 10)]);
    expect(batches.map((b) => store.all("sequences", { batchId: b.id }).length)).toEqual([2, 2, 1]);
    const plan = messages(sequenceIds[0]!);
    expect(plan.map((m) => m.scheduledOn)).toEqual([0, 3, 7, 12].map((d) => addWeekdays(START, d)));
    expect(plan.every(isUnwritten)).toBe(true);
  });

  it("writes the drafts later, one for each touch", async () => {
    const { sequenceIds: [id] } = join(1);
    expect(await writeDrafts(workflow, id!)).toBe(4);
    expect(messages(id!).some(isUnwritten)).toBe(false);
    expect(new Set(messages(id!).map((m) => m.body)).size).toBe(4);
    expect(await writeDrafts(workflow, id!)).toBe(0);
  });

  it("starts colleagues on different days and says who is over the limit", () => {
    const { id: companyId } = store.insert("companies", { name: "One Hospital", domain: "", cik: "", about: "", location: "", industryId: "healthcare-providers", isSample: false });
    const ids = ["Ana", "Ben", "Cam", "Dee"].map((name) => workflow.addContact({ companyId, name: `${name} Person`, title: "VP of Patient Access", email: `${name}@one.example` }).id);
    const limit = store.settings().peoplePerCompany;
    const { sequenceIds, skipped } = addBatches(workflow, campaign.id, { contactIds: ids, startsOn: START, size: 10, gap: 0 });
    expect(sequenceIds).toHaveLength(limit);
    expect(skipped).toHaveLength(ids.length - limit);
    const starts = sequenceIds.map((id) => store.get("sequences", id).startsOn).sort();
    for (let i = 1; i < starts.length; i++) expect(weekdaysBetween(starts[i - 1]!, starts[i]!)).toBeGreaterThanOrEqual(2);
  });

  it("moves emails to the next day when a day is full", () => {
    store.saveSettings({ emailsPerDay: 2 });
    const { sequenceIds } = join(5);
    const days = sequenceIds.map((id) => messages(id)[0]!.scheduledOn).sort();
    expect(days).toEqual([START, START, addWeekdays(START, 1), addWeekdays(START, 1), addWeekdays(START, 2)]);
  });

  it("lets a batch move until somebody received a touch", () => {
    const { batches: [batch], sequenceIds: [id] } = join(2);
    const later = addWeekdays(START, 5);
    editBatch(workflow, batch!.id, { startsOn: later });
    expect(messages(id!).map((m) => m.scheduledOn)).toEqual([0, 3, 7, 12].map((d) => addWeekdays(later, d)));
    for (const m of messages(id!)) store.update("messages", m.id, { body: "Hello", subject: "Hello" });
    sendFirst(id!);
    expect(() => editBatch(workflow, batch!.id, { startsOn: START })).toThrow(/has started/);
    expect(() => changeBatch(workflow, batch!.id, "remove")).toThrow(/has started/);
  });

  it("moves one person to another batch, and removes a batch that did not start", () => {
    const { batches: [first, second], sequenceIds: [id] } = join(2, 1);
    moveToBatch(workflow, id!, second!.id);
    expect(messages(id!)[0]!.scheduledOn).toBe(second!.startsOn);
    changeBatch(workflow, first!.id, "remove");
    expect(store.find("batches", first!.id)).toBeNull();
    changeBatch(workflow, second!.id, "remove");
    expect(store.all("sequences", { campaignId: campaign.id })).toEqual([]);
    expect(store.all("messages", { campaignId: campaign.id })).toEqual([]);
    expect(store.all("matches").filter((m) => m.madeBy === "you")).toEqual([]);
  });

  it("continues a paused batch from tomorrow with the same days between touches", () => {
    const { batches: [batch], sequenceIds: [id] } = join(1);
    changeBatch(workflow, batch!.id, "pause");
    for (const m of messages(id!)) store.update("messages", m.id, { scheduledOn: addWeekdays(m.scheduledOn, -10) });
    store.update("sequences", id!, { startsOn: addWeekdays(START, -10) });
    changeBatch(workflow, batch!.id, "resume");
    const tomorrow = addWeekdays(today(), 1);
    expect(messages(id!).map((m) => m.scheduledOn)).toEqual([0, 3, 7, 12].map((d) => addWeekdays(tomorrow, d)));
    expect(store.get("sequences", id!).startsOn).toBe(tomorrow);
  });
});

describe("who can join", () => {
  it("accepts people without research, and says that only the role supports the choice", () => {
    const [id] = people(1);
    const candidate = candidates(workflow, campaign.id).find((c) => c.contact.id === id)!;
    expect(candidate).toMatchObject({ basis: "role", hold: null });
    addBatches(workflow, campaign.id, { contactIds: [id!], startsOn: START, size: 1, gap: 0 });
    const [match] = store.all("matches").filter((m) => m.madeBy === "you");
    expect(match).toMatchObject({ offeringId: "access-redesign", status: "accepted", evidence: [] });
  });

  it("refuses an offering that a person rejected for the role", () => {
    const match = store.all("matches", { offeringId: "access-redesign", status: "accepted" })[0]!;
    store.update("matches", match.id, { status: "rejected" });
    const held = candidates(workflow, campaign.id).filter((c) => c.company.id === match.companyId && c.persona?.id === match.personaId);
    expect(held.length).toBeGreaterThan(0);
    for (const c of held) expect(c.hold).not.toBeNull();
  });
});

describe("a change to the touches", () => {
  it("adds a touch for people who have not passed its day, and skips the others", () => {
    const { sequenceIds: [early, late] } = join(2);
    store.update("sequences", late!, { startsOn: addWeekdays(today(), -20) });
    const effect = addTouch(workflow, campaign.id, { ...text, channel: "phone", day: 5 });
    expect(effect).toEqual({ changed: 1, kept: 1 });
    expect(messages(early!).map((m) => m.channel)).toEqual(["email", "linkedin_invite", "phone", "email", "email"]);
    expect(messages(early!).map((m) => m.step)).toEqual([1, 2, 3, 4, 5]);
    expect(messages(late!)).toHaveLength(4);
  });

  it("continues a finished sequence, but not one with a reply", async () => {
    const { sequenceIds: [silent, answered] } = join(2);
    for (const id of [silent!, answered!]) {
      await writeDrafts(workflow, id);
      sendFirst(id, 4);
      expect(store.get("sequences", id).status).toBe("finished");
    }
    workflow.recordOutcome(messages(answered!)[3]!.id, "interested");
    expect(addTouch(workflow, campaign.id, { ...text, channel: "email", day: 20 }).changed).toBe(1);
    expect(store.get("sequences", silent!).status).toBe("active");
    expect(store.get("sequences", answered!).status).not.toBe("active");
  });

  it("moves only messages that are not sent and have no date from a person", async () => {
    const { sequenceIds: [a, b, c] } = join(3);
    for (const id of [a!, b!]) await writeDrafts(workflow, id);
    sendFirst(a!, 2);
    const chosen = addWeekdays(START, 4);
    workflow.editMessage(messages(b!)[1]!.id, { scheduledOn: chosen });
    const effect = editTouch(workflow, campaign.id, touches()[1]!.id, { day: 5 });
    expect(effect).toEqual({ changed: 1, kept: 1 });
    expect(messages(b!)[1]!.scheduledOn).toBe(chosen);
    expect(messages(c!)[1]!.scheduledOn).toBe(addWeekdays(START, 5));
    expect(messages(a!)[1]!.status).toBe("sent");
  });

  it("keeps the approval when only the date moves", async () => {
    const { sequenceIds: [id] } = join(1);
    await writeDrafts(workflow, id!);
    workflow.approve(messages(id!)[0]!.id);
    editTouch(workflow, campaign.id, touches()[0]!.id, { day: 1 });
    expect(messages(id!)[0]).toMatchObject({ status: "approved", scheduledOn: addWeekdays(START, 1) });
  });

  it("gives everybody your own text, except where somebody edited or approved a draft", async () => {
    const { sequenceIds: [plain, edited, approved] } = join(3);
    for (const id of [plain!, edited!, approved!]) await writeDrafts(workflow, id);
    workflow.editMessage(messages(edited!)[2]!.id, { body: "My own words." });
    workflow.approve(messages(approved!)[2]!.id);
    const effect = editTouch(workflow, campaign.id, touches()[2]!.id, { subject: "For {company}", body: "Hi {first name}, a note from {my name}." });
    expect(effect).toEqual({ changed: 1, kept: 2 });
    expect(messages(plain!)[2]).toMatchObject({ subject: "For Test Hospital 0", body: expect.stringMatching(/^Hi Pat, a note from \w+\.$/), writer: "you" });
    expect(messages(plain!)[2]!.checks).toEqual([]);
    expect(messages(edited!)[2]!.body).toBe("My own words.");
  });

  it("blocks approval when a fill-in has no value", () => {
    const { sequenceIds: [id] } = join(1);
    editTouch(workflow, campaign.id, touches()[0]!.id, { subject: "Hello", body: "Hi {nickname}." });
    expect(() => workflow.approve(messages(id!)[0]!.id)).toThrow(/placeholder/);
  });

  it("removes a touch from the plan, and keeps what was sent", async () => {
    const { sequenceIds: [sent, waiting] } = join(2);
    await writeDrafts(workflow, sent!);
    sendFirst(sent!, 1);
    expect(removeTouch(workflow, campaign.id, touches()[0]!.id)).toEqual({ changed: 1, kept: 1 });
    expect(touches()).toHaveLength(3);
    expect(messages(sent!)).toHaveLength(4);
    expect(messages(waiting!)).toHaveLength(3);
    const last = touches()[2]!.id;
    removeTouch(workflow, campaign.id, last);
    expect(store.get("campaigns", campaign.id).touches.some((t) => t.id === last)).toBe(false);
  });

  it("finishes a sequence when its last touch is removed", async () => {
    const { sequenceIds: [id] } = join(1);
    await writeDrafts(workflow, id!);
    sendFirst(id!, 3);
    removeTouch(workflow, campaign.id, touches()[3]!.id);
    expect(store.get("sequences", id!).status).toBe("finished");
  });

  it("plans a task in another channel, which needs no text and no approval", () => {
    addTouch(workflow, campaign.id, { ...text, channel: "other", day: 2, purpose: "Mail the 3 page guide" });
    const { sequenceIds: [id] } = join(1);
    const task = messages(id!)[1]!;
    expect(task).toMatchObject({ channel: "other", body: "Mail the 3 page guide", status: "approved" });
    expect(workflow.markSent(task.id).status).toBe("sent");
    expect(() => addTouch(workflow, campaign.id, { ...text, channel: "other", day: 2 })).toThrow(/Write what/);
  });
});

describe("a campaign from before version 0.6", () => {
  it("gets touches and batches, and keeps every text, date and approval", async () => {
    const { sequenceIds: ids } = join(3);
    for (const id of ids) await writeDrafts(workflow, id);
    // The old version had one channel for LinkedIn, no touches and no batches.
    for (const id of ids) {
      for (const m of messages(id)) store.update("messages", m.id, { touchId: null, channel: m.channel === "linkedin_invite" ? "linkedin" : m.channel });
      store.update("sequences", id, { batchId: null as never, startsOn: null as never });
    }
    workflow.approve(messages(ids[0]!)[1]!.id);
    store.update("campaigns", campaign.id, { touches: null as never });
    for (const b of store.all("batches", { campaignId: campaign.id })) store.remove("batches", b.id);
    const before = ids.flatMap(messages);

    upgradeCampaigns(store);
    const after = ids.flatMap(messages);
    expect(after.map((m) => [m.body, m.scheduledOn, m.status])).toEqual(before.map((m) => [m.body, m.scheduledOn, m.status]));
    expect(touches().map((t) => [t.channel, t.day])).toEqual([["email", 0], ["linkedin_invite", 3], ["email", 7], ["email", 12]]);
    expect(store.all("batches", { campaignId: campaign.id })).toHaveLength(1);
    expect(after.every((m) => m.touchId)).toBe(true);
    expect(workflow.markSent(after[1]!.id).status).toBe("sent");
  });
});

describe("calendar file", () => {
  it("has one entry for a touch of a batch on one day", () => {
    const batch = { id: "b", name: "Batch 1" };
    const message = (id: string, name: string) => ({ id, campaignId: "c", touchId: "t", channel: "email" as const, scheduledOn: "2027-01-04", purpose: "First, a question", campaign: "Nursing; spring", batch, contact: { name }, company: "A" });
    const items = calendarItems([message("1", "Ana"), message("2", "Ben")]);
    expect(items).toHaveLength(1);
    const file = toCalendarFile(items, new Date("2027-01-01T00:00:00Z"));
    expect(file).toContain("DTSTART;VALUE=DATE:20270104\r\nDTEND;VALUE=DATE:20270105");
    expect(file).toContain("SUMMARY:Email: 2 people (Nursing\\; spring\\, Batch 1)");
    expect(file.split("\r\n").every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  });
});
