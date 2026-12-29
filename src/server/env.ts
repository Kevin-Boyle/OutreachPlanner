import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

export const ENV_FILE = join(import.meta.dirname, "../../.env");

/** A plain file is not a safe place for these values, so the app does not read them from .env. */
export const SECRET_NAMES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "MAIL_PASSWORD"];

/** Adds the settings in the text of a .env file to `env`. It returns the names of the secrets that it left out. */
export function applySettings(text: string, env: NodeJS.ProcessEnv): string[] {
  const left: string[] = [];
  for (const [name, value] of Object.entries(parseEnv(text))) {
    if (!value) continue;
    if (SECRET_NAMES.includes(name)) left.push(name);
    else env[name] ??= value;
  }
  return left;
}

// This module must be the first import of a program, because other modules read the environment when they load.
export const secretsInFile = existsSync(ENV_FILE) ? applySettings(readFileSync(ENV_FILE, "utf8"), process.env) : [];
