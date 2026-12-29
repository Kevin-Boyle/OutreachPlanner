import Anthropic from "@anthropic-ai/sdk";
import { createCampaign } from "../src/server/campaigns.ts";
import { describe, expect, it } from "vitest";
import { Claude, spentThisMonth } from "../src/server/claude.ts";
import { Store } from "../src/server/db.ts";
import { talk } from "../src/server/develop.ts";
import { ClaudeEngine } from "../src/server/engine-claude.ts";
import { loadPacks, loadSample } from "../src/server/seed.ts";
import { Workflow } from "../src/server/workflow.ts";

/** Replaces the network, so these tests check our side of the exchange and not Claude's answers. */
function setup(answers: { content?: unknown; stop_reason?: string; status?: number }[]) {
  const store = new Store(":memory:");
  loadPacks(store);
  loadSample(store);
  const requests: any[] = [];
  const fakeFetch = async (_url: unknown, init?: { body?: unknown }) => {
    requests.push(JSON.parse(String(init?.body)));
    const { content = {}, stop_reason = "end_turn", status = 200 } = answers[requests.length - 1] ?? {};
    const body = status === 200
      ? { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", stop_reason, stop_sequence: null, content: [{ type: "text", text: JSON.stringify(content) }], usage: { input_tokens: 10_000, output_tokens: 1_000 } }
      : { type: "error", error: { type: "authentication_error", message: "bad key" } };
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  const client = new Anthropic({ apiKey: "test", fetch: fakeFetch as typeof fetch, maxRetries: 0 });
  return { store, requests, workflow: new Workflow(store, new ClaudeEngine(new Claude(store, client))) };
}

const passageNumber = (request: any, words: string) => {
  const before = String(request.messages[0].content).split(words)[0]!;
  return Number([...before.matchAll(/<passage number="(\d+)"/g)].at(-1)![1]);
};

describe("Claude engine", () => {
  it("keeps only items with a true quote, and records the cost", async () => {
    const statement = { topic: "Access", text: "The neurology wait is 88 days.", status: "stated" };
    const quote = "The wait for a first neurology appointment is 88 days.";
    const { store, requests, workflow } = setup([
      { content: { statements: [{ ...statement, evidence: { passage: 1, quote } }, { ...statement, evidence: { passage: 1, quote: "The wait is 98 days for all patients." } }, { ...statement, evidence: { passage: 99, quote } }], signals: [] } },
    ]);
    expect(await workflow.research("juniper-ridge")).toEqual({ statements: 1, signals: 0, discarded: 2 });
    expect(passageNumber(requests[0], quote)).toBe(1);
    expect(requests[0].output_config).toMatchObject({ effort: "medium", format: { type: "json_schema" } });
    expect(requests[0]).not.toHaveProperty("temperature");
    expect(spentThisMonth(store)).toBeCloseTo(0.06);
  });

  it("links the claims in a draft to our proof and to the company's text", async () => {
    const step = { touch: 1, subject: "s", body: "You spent $48 million. We returned 47 minutes per shift.", claims: [] as unknown[] };
    const { store, requests, workflow } = setup([{ content: { plan: { reason: "r", problem: "p", offering: "o", proof: "p", ask: "a" }, steps: [
      { ...step, claims: [
        { text: "Agency cost", passage: 1, quote: "We spent $48 million on agency labor." },
        { text: "Our result", passage: null, quote: "Four medical units returned 47 minutes per shift to each bedside nurse." },
      ] },
      { ...step, touch: 2, body: "You spent $48 million." },
    ] } }]);
    const campaign = createCampaign(store, { name: "N", offeringId: "nursing-time", starter: "email" });
    const sequence = await workflow.addPerson(campaign.id, "hv-c3");
    const [good, bad] = store.all("messages", { sequenceId: sequence.id });
    expect(good!.checks.filter((c) => c.level === "block")).toEqual([]);
    expect(bad!.checks.map((c) => c.rule)).toContain("Number without a source");
    // The answer had no third text, so the touch stays planned and can be written later.
    expect(store.all("messages", { sequenceId: sequence.id })[2]!.body).toBe("");
    expect(good!.writer).toBe("claude");
    // The prompt must contain only the passages that the match quotes.
    expect(requests[0].messages[0].content).not.toContain("operating loss of $31 million");
  });

  it("says that a suggestion is general knowledge if the words are not in the conversation or the research", async () => {
    const edit = (after: string, basis: string, source: string) => ({ field: "problems", action: "add", before: "", after, basis, source, why: "w" });
    const { requests, store, workflow } = setup([{ content: { reply: "Which one costs the most?", personas: [], offerings: [], industries: [], edits: [
      edit("Letters cause calls", "you", "letters cause most of the calls"),
      edit("Calls double in January", "research", "Calls doubled in January, mostly about claim letters."),
      edit("Staff leave often", "you", "half of my staff leave each year"),
    ] } }]);
    const talks = await talk(store, workflow.engine, "persona", "payer-member", "She told me that letters cause most of the calls.");
    expect(talks[1]!.suggestions.map((s) => s.basis)).toEqual(["you", "research", "general"]);
    const { messages, system } = requests[0];
    expect(messages[0].content).toContain("Healthcare and life sciences, Healthcare payers");
    expect(messages[0].content).toContain("Contact center leader, Banks and credit unions");
    expect(system).toContain("one persona");
    expect(store.get("personas", "payer-member").problems).toHaveLength(2);
  });

  it.each([
    [{ stop_reason: "refusal" }, /declined/],
    [{ stop_reason: "max_tokens" }, /cut off/],
    [{ stop_reason: "schema_enforcement_failed" }, /format/],
    [{ status: 401 }, /not valid/],
  ])("explains a failure: %j", async (answer, message) => {
    const { workflow, store } = setup([answer]);
    const before = store.all("statements", { companyId: "harbor-valley" });
    await expect(workflow.research("harbor-valley")).rejects.toThrow(message);
    expect(store.all("statements", { companyId: "harbor-valley" })).toEqual(before);
  });

  it("stops at the monthly limit", async () => {
    const { store, requests, workflow } = setup([]);
    store.saveSettings({ monthlyLimitUsd: 0 });
    await expect(workflow.research("harbor-valley")).rejects.toThrow(/monthly limit/);
    expect(requests).toHaveLength(0);
  });
});
