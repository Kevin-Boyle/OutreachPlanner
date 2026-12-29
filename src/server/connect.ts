import { secretsInFile, ENV_FILE } from "./env.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { Writable } from "node:stream";
import { createInterface } from "node:readline/promises";
import { parseEnv } from "node:util";
import { checkKey } from "./claude.ts";
import { Refused } from "./db.ts";
import { type MailConfig, ServerMailbox } from "./mail.ts";
import { GMAIL, type SecretName, SystemStore, moveSecrets } from "./secrets.ts";

const HELP = `Usage:
  npm run connect           Show what is connected
  npm run connect mail      Connect a mail account
  npm run connect claude    Save a Claude key
  npm run connect move      Move the secrets out of .env
  npm run connect remove mail
  npm run connect remove claude`;

const store = new SystemStore();

/** Asks a question in the terminal. A hidden answer does not appear on the screen, and the shell does not record it. */
async function ask(question: string, { hidden = false, standard = "" } = {}): Promise<string> {
  if (!process.stdin.isTTY) throw new Refused("Run this command in a terminal, because it asks for the values.");
  const output = hidden ? new Writable({ write: (_chunk, _encoding, done) => done() }) : process.stdout;
  const prompt = `${question}${standard && ` [${standard}]`}: `;
  if (hidden) process.stdout.write(prompt);
  const lines = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  lines.on("SIGINT", () => process.exit(130));
  try {
    return (await lines.question(hidden ? "" : prompt)).trim() || standard;
  } finally {
    lines.close();
    if (hidden) process.stdout.write("\n");
  }
}

async function connectMail(): Promise<void> {
  const user = await ask("Email address");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) throw new Refused("That is not an email address.");
  const gmail = /^y/i.test(await ask("Is it a Gmail or Google Workspace account? y/n", { standard: "y" }));
  const servers = gmail ? GMAIL : {
    smtpHost: await ask("SMTP server"), smtpPort: Number(await ask("SMTP port", { standard: "465" })),
    imapHost: await ask("IMAP server"), imapPort: Number(await ask("IMAP port", { standard: "993" })),
  };
  if (/(office365|outlook)\.com$/i.test(servers.imapHost)) {
    throw new Refused("Microsoft does not let an app read this mail with a password. This app cannot connect to it yet.");
  }
  if (gmail) console.log("Use an app password, not your normal password: https://myaccount.google.com/apppasswords");
  const typed = await ask("App password (hidden)", { hidden: true });
  const config: MailConfig = { user, password: gmail ? typed.replace(/\s/g, "") : typed, ...servers };
  if (!config.password) throw new Refused("No password was entered. Nothing was saved.");
  console.log("Checking the sign-in...");
  await new ServerMailbox(config).check();
  await store.set("mail", JSON.stringify(config));
  console.log(`Saved in the ${store.name}. Start the planner again to use ${user}.`);
}

async function connectClaude(): Promise<void> {
  const key = await ask("Claude key (hidden)", { hidden: true });
  if (!key) throw new Refused("No key was entered. Nothing was saved.");
  console.log("Checking the key...");
  await checkKey(key);
  await store.set("claude", key);
  console.log(`Saved in the ${store.name}. Start the planner again to use it.`);
}

async function move(): Promise<void> {
  if (secretsInFile.length === 0) return console.log("There are no secrets in .env.");
  const before = readFileSync(ENV_FILE, "utf8");
  const { text, moved } = await moveSecrets(before, parseEnv(before), store);
  if (moved.length > 0) {
    writeFileSync(ENV_FILE, text);
    console.log(`Moved to the ${store.name}: ${moved.join(" and ")}. The lines are no longer in .env.`);
    console.log("A backup of this folder can still have the old file. If other people can see one, make a new password or key and cancel the old one.");
  }
  const after = parseEnv(text);
  const left = secretsInFile.filter((name) => after[name]);
  if (left.length > 0) console.log(`Still in .env, and not used: ${left.join(", ")}. Delete these lines.`);
}

async function show(): Promise<void> {
  const saved = await store.get("mail");
  console.log(`Mail:   ${saved ? (JSON.parse(saved) as MailConfig).user : "not connected"}`);
  console.log(`Claude: ${(await store.get("claude")) ? "a key is saved" : "no key is saved"}`);
  console.log(`Kept in the ${store.name}.\n\n${HELP}`);
}

async function remove(name: string | undefined): Promise<void> {
  if (name !== "mail" && name !== "claude") throw new Refused(HELP);
  const removed = await store.remove(name satisfies SecretName);
  console.log(removed ? `Removed from the ${store.name}. Also cancel the ${name === "mail" ? "app password" : "key"} at the provider if you no longer need it.` : "Nothing was saved.");
}

const [command, target] = process.argv.slice(2);
const commands: Record<string, () => Promise<void>> = { mail: connectMail, claude: connectClaude, move, remove: () => remove(target) };
try {
  if (command && !commands[command]) throw new Refused(HELP);
  await (command ? commands[command]! : show)();
} catch (error) {
  // The full error can contain values from the request, so only the message is shown.
  console.error((error as Error).message);
  process.exitCode = 1;
}
