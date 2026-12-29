import type { EntryOptions } from "@napi-rs/keyring";
import { Refused } from "./db.ts";
import type { MailConfig } from "./mail.ts";

export type SecretName = "claude" | "mail";

/** Where the app keeps passwords and keys. A shared server can supply a different store. */
export interface SecretStore {
  readonly name: string;
  get(name: SecretName): Promise<string | null>;
  set(name: SecretName, value: string): Promise<void>;
  /** Returns false if there was nothing to remove. */
  remove(name: SecretName): Promise<boolean>;
}

const SERVICE = "outreach-planner";
const STORE_NAMES: Partial<Record<NodeJS.Platform, string>> = { darwin: "Mac Keychain", win32: "Windows Credential Manager" };

/** The credential store of the operating system. */
export class SystemStore implements SecretStore {
  readonly name = STORE_NAMES[process.platform] ?? "system keyring";

  get(name: SecretName) {
    return this.use(name, (entry) => entry.getPassword());
  }

  async set(name: SecretName, value: string) {
    await this.use(name, (entry) => entry.setPassword(value));
    if ((await this.get(name)) !== value) throw new Refused(`The ${this.name} did not keep the value.`);
  }

  remove(name: SecretName) {
    return this.use(name, (entry) => entry.deletePassword());
  }

  private async use<R>(name: SecretName, work: (entry: import("@napi-rs/keyring").AsyncEntry) => Promise<R>): Promise<R> {
    try {
      const { AsyncEntry } = await import("@napi-rs/keyring");
      // The other store on Linux loses its content when the computer restarts, so it is not used.
      const options: EntryOptions = { linux: { store: "secret-service" } };
      return await work(new AsyncEntry(SERVICE, name, options));
    } catch (error) {
      if ((error as { code?: string }).code === "NoStorageAccess") throw new Refused(`The ${this.name} is locked, or access was refused.`);
      throw new Refused(`The ${this.name} is not available on this computer (${(error as Error).message}).`);
    }
  }
}

export interface Connections {
  claudeKey: string | null;
  mail: MailConfig | null;
}

/** A value in the environment has priority, so that a password manager or a server can supply it for one run. */
export async function readConnections(store: SecretStore, env: NodeJS.ProcessEnv = process.env): Promise<Connections> {
  const saved = env.ANTHROPIC_API_KEY ? null : await store.get("claude");
  const mail = mailFromEnvironment(env) ?? parseMail(await store.get("mail"));
  return { claudeKey: env.ANTHROPIC_API_KEY || saved, mail };
}

const parseMail = (saved: string | null) => (saved ? (JSON.parse(saved) as MailConfig) : null);

export const GMAIL = { smtpHost: "smtp.gmail.com", smtpPort: 465, imapHost: "imap.gmail.com", imapPort: 993 };

export function mailFromEnvironment(env: Record<string, string | undefined>): MailConfig | null {
  const { MAIL_USER: user, MAIL_PASSWORD: password } = env;
  if (!user || !password) return null;
  return {
    user, password,
    smtpHost: env.SMTP_HOST || GMAIL.smtpHost, smtpPort: Number(env.SMTP_PORT || GMAIL.smtpPort),
    imapHost: env.IMAP_HOST || GMAIL.imapHost, imapPort: Number(env.IMAP_PORT || GMAIL.imapPort),
  };
}

const MOVED = ["ANTHROPIC_API_KEY", "MAIL_USER", "MAIL_PASSWORD", "SMTP_HOST", "SMTP_PORT", "IMAP_HOST", "IMAP_PORT"];

/** Saves the secrets from the text of a .env file, then returns the text without them. */
export async function moveSecrets(text: string, values: Record<string, string | undefined>, store: SecretStore): Promise<{ text: string; moved: SecretName[] }> {
  const moved: SecretName[] = [];
  const mail = mailFromEnvironment(values);
  if (values.ANTHROPIC_API_KEY) {
    await store.set("claude", values.ANTHROPIC_API_KEY);
    moved.push("claude");
  }
  if (mail) {
    await store.set("mail", JSON.stringify(mail));
    moved.push("mail");
  }
  const names = MOVED.filter((n) => (n === "ANTHROPIC_API_KEY" ? moved.includes("claude") : moved.includes("mail")));
  const line = new RegExp(`^\\s*(export\\s+)?(${names.join("|")})\\s*=`);
  return { moved, text: names.length ? text.split("\n").filter((l) => !line.test(l)).join("\n") : text };
}
