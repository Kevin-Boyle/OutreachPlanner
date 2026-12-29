import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { createTransport } from "nodemailer";
import { Refused } from "./db.ts";

export interface OutgoingMail {
  mailId: string;
  fromName: string;
  to: string;
  subject: string;
  text: string;
}

export interface IncomingMail {
  /** The Message-ID header. */
  id: string;
  from: string;
  subject: string;
  text: string;
  receivedOn: string;
  /** The Message-IDs from the In-Reply-To and References headers. */
  references: string[];
  /** True for a vacation notice and other mail that a program wrote. */
  isAutomatic: boolean;
}

export interface Mailbox {
  readonly address: string;
  send(mail: OutgoingMail): Promise<void>;
  /** Returns mail that arrived on or after this day. */
  since(day: string): Promise<IncomingMail[]>;
}

/** The mail server did not accept the email, so it is safe to try again. */
export class NotSent extends Error {}

export interface MailConfig {
  user: string;
  password: string;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
}

const MAX_MAILS = 500;
const MAX_BYTES = 200_000;

/** Errors from before the message text was accepted. After any other error, the result is not certain. */
const SURELY_NOT_SENT = new Set(["EAUTH", "EDNS", "ECONNREFUSED", "ENOTFOUND", "EENVELOPE", "EMESSAGE", "ETLS"]);

export class ServerMailbox implements Mailbox {
  readonly address: string;
  private readonly config: MailConfig;
  /** Tests use a local server without encryption. */
  private readonly allowPlain: boolean;

  constructor(config: MailConfig, allowPlain = false) {
    this.config = config;
    this.address = config.user;
    this.allowPlain = allowPlain;
  }

  private smtp() {
    const { smtpHost: host, smtpPort: port, user, password } = this.config;
    return createTransport({
      host, port, secure: port === 465, requireTLS: !this.allowPlain, ignoreTLS: this.allowPlain,
      auth: { user, pass: password }, connectionTimeout: 20_000, socketTimeout: 60_000,
    });
  }

  private imap() {
    const { imapHost: host, imapPort: port, user, password } = this.config;
    // Without `doSTARTTLS`, the password can go to the server without encryption.
    const client = new ImapFlow({ host, port, secure: port === 993, ...(port === 993 ? {} : { doSTARTTLS: true }), auth: { user, pass: password }, logger: false });
    client.on("error", () => {}); // The awaited calls also reject, so this error is not lost.
    return client;
  }

  /** Signs in to both servers. It does not send or read mail. */
  async check(): Promise<void> {
    const [transport, client] = [this.smtp(), this.imap()];
    try {
      await transport.verify();
      await client.connect();
    } catch (error) {
      const { code, authenticationFailed } = error as { code?: string; authenticationFailed?: boolean };
      if (code === "EAUTH" || authenticationFailed) throw new Refused("The mail server refused the address or the password. Nothing was saved.");
      throw new Refused(`The mail server could not be used: ${(error as Error).message}. Nothing was saved.`);
    } finally {
      transport.close();
      client.close();
    }
  }

  async send(mail: OutgoingMail): Promise<void> {
    const { user } = this.config;
    const transport = this.smtp();
    try {
      await transport.sendMail({
        messageId: mail.mailId,
        from: { name: mail.fromName, address: user },
        to: { name: "", address: mail.to },
        subject: mail.subject,
        text: mail.text,
        headers: { "List-Unsubscribe": `<mailto:${user}?subject=no%20thanks>` },
      });
    } catch (error) {
      const { code = "", responseCode } = error as { code?: string; responseCode?: number };
      if (code === "EAUTH") throw new NotSent("The mail server refused the user name or the password.");
      // A response code means that the server answered, and the answer was no.
      if (responseCode !== undefined || SURELY_NOT_SENT.has(code)) throw new NotSent((error as Error).message);
      throw error;
    } finally {
      transport.close();
    }
  }

  async since(day: string): Promise<IncomingMail[]> {
    const client = this.imap();
    try {
      await client.connect();
      const lock = await client.getMailboxLock("INBOX", { readOnly: true });
      try {
        const found = (await client.search({ since: new Date(`${day}T00:00:00Z`) }, { uid: true })) || [];
        const uids = (found as number[]).slice(-MAX_MAILS);
        const mails: IncomingMail[] = [];
        if (uids.length === 0) return mails;
        for await (const item of client.fetch(uids, { source: { maxLength: MAX_BYTES } }, { uid: true })) {
          if (item.source) mails.push(await parseMail(item.source));
        }
        return mails;
      } finally {
        lock.release();
      }
    } catch (error) {
      if ((error as { authenticationFailed?: boolean }).authenticationFailed) throw new Refused("The mail server refused the user name or the password.");
      throw new Refused(`The inbox could not be read: ${(error as Error).message}`);
    } finally {
      await client.logout().catch(() => client.close());
    }
  }
}

export async function parseMail(source: Buffer | string): Promise<IncomingMail> {
  const mail = await simpleParser(source, { skipImageLinks: true });
  const header = (name: string) => String(mail.headers.get(name) ?? "").toLowerCase();
  const references = [mail.inReplyTo, ...(Array.isArray(mail.references) ? mail.references : [mail.references])];
  // A delivery failure keeps the headers of the failed email in an attachment.
  const attached = mail.attachments.filter((a) => /^(message|text)\//.test(a.contentType)).map((a) => a.content.toString("utf8"));
  const from = mail.from?.value[0]?.address ?? "";
  const received = (mail.date ?? new Date()).toISOString();
  return {
    id: mail.messageId ?? `${from} ${received} ${mail.subject ?? ""}`,
    from,
    subject: mail.subject ?? "",
    text: [mail.text ?? "", ...attached].join("\n"),
    receivedOn: received.slice(0, 10),
    references: references.filter((r): r is string => Boolean(r)),
    isAutomatic: (header("auto-submitted") !== "" && header("auto-submitted") !== "no") || header("x-autoreply") !== "" || /^(bulk|auto_reply|junk)$/.test(header("precedence")),
  };
}

export const isBounceSender = (from: string) => /^(mailer-daemon|postmaster)@/i.test(from);

const OPT_OUT = /^\W*(no,? thanks?|no thank you|unsubscribe|(please )?stop(?=[ \t\r.!]*(\n|$))|opt[ -]?out|remove me|take me off|(please )?(do not|don't|stop) (contact(ing)?|e-?mail(ing)?|writ(e|ing))|please (unsubscribe|remove me|take me off))(\b|$)/i;

export function mailKind(mail: IncomingMail): "reply" | "automatic" | "bounce" | "opt-out" {
  if (isBounceSender(mail.from)) {
    // Codes that start with 4 are temporary. The mail server tries again.
    return /\b5\.\d{1,3}\.\d{1,3}\b|\b55[0-4]\b/.test(mail.text) ? "bounce" : "automatic";
  }
  if (OPT_OUT.test(withoutQuotedText(mail.text)) || OPT_OUT.test(mail.subject)) return "opt-out";
  return mail.isAutomatic || /^(automatic reply|out of office|auto(-| )?reply)/i.test(mail.subject) ? "automatic" : "reply";
}

/** Keeps the new text of a reply. The quoted email below it contains our own opt-out sentence. */
export function withoutQuotedText(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const end = lines.findIndex((line, i) =>
    /^>/.test(line) ||
    /^-{2,} ?(original message|forwarded message)/i.test(line) ||
    /^_{10,}$/.test(line.trim()) ||
    /^(from|sent): .+/i.test(line) && i > 0 ||
    /^on .+ wrote:$/i.test(line.trim()) ||
    (/^on .+/i.test(line) && /wrote:$/i.test(lines[i + 1]?.trim() ?? "")),
  );
  return (end < 0 ? lines : lines.slice(0, end)).join("\n").trim();
}
