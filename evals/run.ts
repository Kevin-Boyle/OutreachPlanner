import "../src/server/env.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { connectClaude, spentThisMonth } from "../src/server/claude.ts";
import { Store } from "../src/server/db.ts";
import { ClaudeEngine } from "../src/server/engine-claude.ts";
import { LocalEngine } from "../src/server/engine-local.ts";
import { SystemStore, readConnections } from "../src/server/secrets.ts";
import { loadPacks, loadSample } from "../src/server/seed.ts";
import { Workflow } from "../src/server/workflow.ts";

// Measures how often the matching step chooses the offering that a person chose, or correctly chooses none.
interface Case { persona: string; expect: string; text: string }
const cases: Case[] = parse(readFileSync(join(import.meta.dirname, "cases.yaml"), "utf8"));

const store = new Store(":memory:");
loadPacks(store);
loadSample(store);
const claude = connectClaude(store, (await readConnections(new SystemStore()).catch(() => null))?.claudeKey ?? null);
const engine = claude ? new ClaudeEngine(claude) : new LocalEngine();
const workflow = new Workflow(store, engine);

let correct = 0;
for (const [i, { persona, expect, text }] of cases.entries()) {
  const company = store.insert("companies", { name: `Case ${i + 1}`, industryId: "healthcare-providers", domain: "", about: "", location: "", cik: "", isSample: true });
  workflow.addSource(company.id, { title: "Text", url: "", kind: "pasted", publishedOn: null, text });
  await workflow.match(company.id);
  const matches = store.all("matches", { companyId: company.id, personaId: persona }).sort((a, b) => b.fit - a.fit);
  const got = matches.find((m) => m.offeringId)?.offeringId ?? "none";
  if (got === expect) correct++;
  console.log(`${got === expect ? "ok   " : "WRONG"} ${persona.padEnd(15)} expected ${expect.padEnd(21)} got ${got}`);
}
console.log(`\n${correct} of ${cases.length} correct, engine: ${engine.name}`);
if (engine.name === "claude") console.log(`Cost: $${spentThisMonth(store).toFixed(2)}`);
