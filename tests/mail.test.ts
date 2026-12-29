import type { AddressInfo } from "node:net";
import { SMTPServer } from "smtp-server";
import { afterEach, describe, expect, it } from "vitest";
import { type IncomingMail, type Mailbox, NotSent, type OutgoingMail, ServerMailbox, mailKind, parseMail, withoutQuotedText } from "../src/server/mail.ts";
import { today } from "../src/shared/dates.ts";
import { sample } from "./helpers.ts";

const TEODOR = "hv-c2";
const incoming = (patch: Partial<IncomingMail>): IncomingMail => ({ id: "<r1@x>", from: "teodor.lindqvist@harborvalley.example", subject: "Re: Scheduling", text: "Can we talk?", receivedOn: today(), references: [], isAutomatic: false, ...patch });

function setup(send: (mail: OutgoingMail) => Promise<void> = async () => {}) {
  const s = sample();
  const sent: OutgoingMail[] = [];
  const mailbox: Mailbox = { address: "rowan@tallgrassreed.example", since: async () => [], send: async (m) => { await send(m); sent.push(m); } };
  const sequence = s.store.all("sequences", { contactId: TEODOR })[0]!;
  const messages = s.store.all("messages", { sequenceId: sequence.id });
  const first = messages[0]!;
  return { ...s, sent, mailbox, sequence, messages, first };
}

describe("sending", () => {
  it("sends the approved text once, to the approved person", async () => {
    const { workflow, store, mailbox, sent, first } = setup();
    await expect(workflow.send(first.id, mailbox)).rejects.toThrow(/Approve/);
    workflow.approve(first.id);
    const both = await Promise.allSettled([workflow.send(first.id, mailbox), workflow.send(first.id, mailbox)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "teodor.lindqvist@harborvalley.example", subject: first.subject });
    expect(sent[0]!.text).toContain("100 Sample Street");
    expect(store.get("messages", first.id)).toMatchObject({ status: "sent", mailId: sent[0]!.mailId });
  });
  it("lets the person try again if the server refused", async () => {
    const { workflow, store, mailbox, first } = setup(async () => { throw new NotSent("Mailbox full"); });
    workflow.approve(first.id);
    await expect(workflow.send(first.id, mailbox)).rejects.toThrow(/not sent. Mailbox full/);
    expect(store.get("messages", first.id)).toMatchObject({ status: "approved", mailId: null });
  });
  it("asks the person if the result is not certain", async () => {
    const { workflow, store, mailbox, first } = setup(async () => { throw new Error("socket closed"); });
    workflow.approve(first.id);
    await expect(workflow.send(first.id, mailbox)).rejects.toThrow(/Sent folder/);
    await expect(workflow.send(first.id, mailbox)).rejects.toThrow(/Approve/);
    expect(() => workflow.editMessage(first.id, { body: "x" })).toThrow(/cannot be changed/);
    expect(workflow.settleSending(first.id, true).status).toBe("sent");
    expect(store.get("contacts", TEODOR).lastContactedOn).toBe(today());
  });
  it("respects the daily limit and refuses LinkedIn steps", async () => {
    const { workflow, store, mailbox, messages, first } = setup();
    store.saveSettings({ emailsPerDay: 1 });
    for (const m of messages) workflow.approve(m.id);
    await expect(workflow.send(messages[1]!.id, mailbox)).rejects.toThrow(/Only an email/);
    await workflow.send(first.id, mailbox);
    await expect(workflow.send(messages[2]!.id, mailbox)).rejects.toThrow(/daily limit/);
  });
});

describe("the inbox", () => {
  const sentOne = async () => {
    const s = setup();
    for (const m of s.messages) s.workflow.approve(m.id);
    const { mailId } = await s.workflow.send(s.first.id, s.mailbox);
    return { ...s, mailId: mailId! };
  };
  it("stops the sequence at the first reply, once, and waits for the person", async () => {
    const { workflow, store, sequence, mailId } = await sentOne();
    const reply = incoming({ from: "assistant@harborvalley.example", references: [mailId] });
    expect(workflow.receive([reply, reply])).toBe(1);
    expect(workflow.receive([reply])).toBe(0);
    expect(store.get("sequences", sequence.id).status).toBe("stopped");
    expect(store.all("messages", { sequenceId: sequence.id, status: "approved" })).toEqual([]);
    expect(store.all("replies")).toMatchObject([{ kind: "reply", handled: false, contactId: TEODOR }]);
    workflow.recordOutcome(store.all("replies")[0]!.messageId, "interested");
    expect(store.all("replies")[0]!.handled).toBe(true);
  });
  it("uses the sender's address if the reply has no reference", async () => {
    const { workflow } = await sentOne();
    expect(workflow.receive([incoming({ from: "Teodor.Lindqvist@HarborValley.example" })])).toBe(1);
    expect(workflow.receive([incoming({ id: "<2@x>", from: "friend@else.example" })])).toBe(0);
  });
  it("obeys an opt-out without a person", async () => {
    const { workflow, store, mailId } = await sentOne();
    workflow.receive([incoming({ text: "No thanks.\n\nOn Mon, Rowan wrote:\n> Hi", references: [mailId] })]);
    expect(store.get("contacts", TEODOR).optedOut).toBe(true);
  });
  it("continues after a vacation notice", async () => {
    const { workflow, store, sequence, mailId } = await sentOne();
    workflow.receive([incoming({ isAutomatic: true, references: [mailId] })]);
    expect(store.get("sequences", sequence.id).status).toBe("active");
  });
  it("finds a delivery failure from the text", async () => {
    const { workflow, store, sequence, mailId } = await sentOne();
    workflow.receive([incoming({ from: "mailer-daemon@googlemail.example", text: `550 5.1.1 No such user\nMessage-ID: ${mailId}` })]);
    expect(store.get("sequences", sequence.id).statusReason).toMatch(/address did not work/);
    expect(store.get("contacts", TEODOR).emailVerified).toBe(false);
  });
});

describe("reading a reply", () => {
  it("removes the quoted email", () => {
    expect(withoutQuotedText("Yes.\n\nOn Tue, Jan 5, 2027 at 9:00 AM Rowan <r@x.example>\nwrote:\n> reply \"no thanks\"")).toBe("Yes.");
    expect(withoutQuotedText("Yes.\n\nFrom: Rowan\nSent: Monday")).toBe("Yes.");
  });
  it.each([
    ["Unsubscribe", "opt-out"],
    ["please remove me from your list", "opt-out"],
    ["Please stop emailing me", "opt-out"],
    ["No thank you", "opt-out"],
    ["Stop by our office on Tuesday, I would like to hear more", "reply"],
    ["Nobody here owns this", "reply"],
    ["Sure.\n\n> If you do not want more email from me, reply \"no thanks\"", "reply"],
  ])("%j is %s", (text, kind) => expect(mailKind(incoming({ text }))).toBe(kind));
  it("reads headers from a real message", async () => {
    const mail = await parseMail("From: A <a@b.example>\r\nMessage-ID: <n@b>\r\nIn-Reply-To: <m@t>\r\nReferences: <k@t> <m@t>\r\nAuto-Submitted: auto-replied\r\nDate: Tue, 05 Jan 2027 10:00:00 +0000\r\nSubject: Away\r\n\r\nI am away.\r\n");
    expect(mail).toMatchObject({ id: "<n@b>", from: "a@b.example", receivedOn: "2027-01-05", isAutomatic: true });
    expect(mail.references).toContain("<m@t>");
  });
});

describe("a real SMTP connection", () => {
  let server: SMTPServer;
  afterEach(() => new Promise<void>((done) => server.close(() => done())));
  const start = (options: ConstructorParameters<typeof SMTPServer>[0]) =>
    new Promise<ServerMailbox>((ready) => {
      server = new SMTPServer({ authOptional: true, disabledCommands: ["STARTTLS"], allowInsecureAuth: true, onAuth: (a, _s, cb) => (a.password === "right" ? cb(null, { user: a.username! }) : cb(new Error("bad"))), ...options });
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.server.address() as AddressInfo;
        ready(new ServerMailbox({ user: "me@t.example", password: "right", smtpHost: "127.0.0.1", smtpPort: port, imapHost: "", imapPort: 0 }, true));
      });
    });
  const mail = { mailId: "<abc@t.example>", fromName: "Rowan, Ellery", to: "a@b.example", subject: "Hello", text: "Line one\n\nLine two" };

  it("delivers the text with our Message-ID", async () => {
    let received = "";
    const mailbox = await start({ onData: (stream, _s, cb) => { stream.on("data", (d) => (received += d)); stream.on("end", () => cb()); } });
    await mailbox.send(mail);
    expect(received).toContain("Message-ID: <abc@t.example>");
    expect(received).toContain("List-Unsubscribe: <mailto:me@t.example");
    expect((await parseMail(received)).text).toContain("Line one\n\nLine two");
  });
  it("knows that a refused recipient means not sent", async () => {
    const mailbox = await start({ onRcptTo: (_a, _s, cb) => cb(new Error("No such user")) });
    await expect(mailbox.send(mail)).rejects.toBeInstanceOf(NotSent);
  });
  it("does not call a broken connection not sent", async () => {
    const mailbox = await start({ onData: (stream, session) => { stream.resume(); stream.on("end", () => (server as any).connections.forEach((c: any) => c._socket.destroy())); void session; } });
    const error = await mailbox.send(mail).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NotSent);
  });
});
