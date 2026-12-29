import "../src/server/env.ts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parse } from "yaml";
import { type Claude, MODEL, connectClaude, costUsd, spentThisMonth } from "../src/server/claude.ts";
import { Store } from "../src/server/db.ts";
import type { Engine } from "../src/server/engine.ts";
import { ClaudeEngine } from "../src/server/engine-claude.ts";
import { LocalEngine } from "../src/server/engine-local.ts";
import { SystemStore, readConnections } from "../src/server/secrets.ts";
import { loadPacks, loadSample } from "../src/server/seed.ts";
import { Workflow } from "../src/server/workflow.ts";

// Measures how often the matching step chooses the offering that a person chose, or correctly chooses none.
interface Case { persona: string; expect: string; text: string }
interface Result extends Case { number: number; got: string; matches: object[]; discarded: number; error?: string }

const CASES: Case[] = parse(readFileSync(join(import.meta.dirname, "cases.yaml"), "utf8"));
const LIMIT_USD = 5;
const AT_ONCE = 3;
/** Nobody has measured the length of an answer yet, so the estimate uses a wide range. The largest answer is the limit in claude.ts. */
const ANSWER_TOKENS = { low: 2_000, high: 8_000 };

const store = new Store(":memory:");
loadPacks(store);
loadSample(store);
store.saveSettings({ monthlyLimitUsd: LIMIT_USD });

async function runCase(engine: Engine, index: number): Promise<Result> {
  const { persona, expect, text } = CASES[index]!;
  const company = store.insert("companies", { name: `Case ${index + 1}`, industryId: "healthcare-providers", domain: "", about: "", location: "", cik: "", isSample: true });
  const workflow = new Workflow(store, engine);
  workflow.addSource(company.id, { title: "Text", url: "", kind: "pasted", publishedOn: null, text });
  const base = { number: index + 1, persona, expect, text };
  try {
    const { discarded } = await workflow.match(company.id);
    const all = store.all("matches", { companyId: company.id }).sort((a, b) => b.fit - a.fit);
    const got = all.find((m) => m.personaId === persona && m.offeringId)?.offeringId ?? "none";
    // The answers for the other roles have no correct choice here, but they help to understand a mistake.
    const matches = all.map(({ personaId, offeringId, fit, problem, reason, counter, evidence }) => ({ personaId, offeringId, fit, problem, reason, counter, quotes: evidence.map((e) => e.quote) }));
    return { ...base, got, matches, discarded };
  } catch (error) {
    return { ...base, got: "error", matches: [], discarded: 0, error: (error as Error).message };
  }
}

/** Builds the real requests without sending them, to count what goes in. */
async function charactersToSend(): Promise<number> {
  let total = 0;
  const counter = { ask: async ({ system, input }: { system: string; input: string }) => { total += system.length + input.length; return { matches: [] }; } };
  for (const i of CASES.keys()) await runCase(new ClaudeEngine(counter as unknown as Claude), i);
  return total;
}

async function confirmed(): Promise<boolean> {
  if (process.argv.includes("--yes")) return true;
  if (!process.stdin.isTTY) {
    console.log("To run it without a question, use: npm run eval -- --yes");
    return false;
  }
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await lines.question("Run the test? y/n: ");
  lines.close();
  return /^y/i.test(answer.trim());
}

const score = (results: Result[]) => results.filter((r) => r.got === r.expect).length;

const keywords: Result[] = [];
for (const i of CASES.keys()) keywords.push(await runCase(new LocalEngine(), i));
console.log(`Keywords, without Claude: ${score(keywords)} of ${CASES.length} correct.\n`);

const connection = await readConnections(new SystemStore()).catch((error: Error) => console.log(error.message));
const claude = connectClaude(store, connection?.claudeKey ?? null);
if (!claude) {
  console.log("Claude is not connected, so only the keyword result is available. Run `npm run connect claude`, then run this test again.");
  process.exit(1);
}

const inputTokens = (await charactersToSend()) / 3.5;
const estimate = (answer: number) => `$${costUsd(MODEL, inputTokens, answer * CASES.length).toFixed(2)}`;
console.log(`The Claude test sends ${CASES.length} short invented texts to ${MODEL}. No real company or person is in them.`);
console.log(`Likely cost: ${estimate(ANSWER_TOKENS.low)} to ${estimate(ANSWER_TOKENS.high)}. The length of the answers is a guess, so no new request starts after $${LIMIT_USD}.\n`);
if (!(await confirmed())) process.exit(0);

const started = Date.now();
const results: Result[] = [];
const report = (r: Result) => {
  results.push(r);
  console.log(`${r.got === r.expect ? "ok   " : "WRONG"} ${String(r.number).padStart(2)} ${r.persona.padEnd(15)} expected ${r.expect.padEnd(21)} got ${r.error ?? r.got}`);
};
const engine = new ClaudeEngine(claude);
// The first case runs alone. If the key or the request is wrong, the test stops here.
report(await runCase(engine, 0));
if (!results[0]!.error) {
  const waiting = [...CASES.keys()].slice(1);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let i = waiting.shift(); i !== undefined; i = waiting.shift()) report(await runCase(engine, i));
  }));
}
results.sort((a, b) => a.number - b.number);

const cost = Number(spentThisMonth(store).toFixed(4));
const failed = results.filter((r) => r.error).length;
if (results.length < CASES.length) console.log("\nThe first case could not run, so the test stopped. This says nothing about the matching.");
else console.log(`\nClaude: ${score(results)} of ${CASES.length} correct${failed ? `, ${failed} with an error` : ""}. Keywords: ${score(keywords)} of ${CASES.length}.`);
console.log(`Cost: $${cost.toFixed(2)}. Time: ${Math.round((Date.now() - started) / 1000)} seconds.`);

const folder = join(import.meta.dirname, "results");
const file = join(folder, `${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.json`);
mkdirSync(folder, { recursive: true });
const usage = store.all("usage").map(({ model, inputTokens: input, outputTokens: output, costUsd: usd }) => ({ model, input, output, usd }));
writeFileSync(file, `${JSON.stringify({ model: MODEL, correct: score(results), of: CASES.length, keywordsCorrect: score(keywords), cost, usage, results }, null, 2)}\n`);
console.log(`Details, with Claude's reasons for each case: ${file}`);
if (failed) process.exitCode = 1;
