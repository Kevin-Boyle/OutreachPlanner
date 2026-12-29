import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { type Store, Refused } from "./db.ts";

export const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-6";

/** US dollars for one million tokens. Update this table if prices change. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-6": { input: 4, output: 20 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-6": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};
const priceOf = (model: string) => PRICES[model] ?? { input: 5, output: 25 };

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const price = priceOf(model);
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

/** A rough estimate before a call. It assumes 3.5 characters for each token. */
export const estimateUsd = (inputCharacters: number, outputTokens: number) =>
  costUsd(MODEL, inputCharacters / 3.5, outputTokens);

export function spentThisMonth(store: Store): number {
  const row = store.sql
    .prepare("select coalesce(sum(costUsd), 0) as total from usage where createdAt >= ?")
    .get(`${new Date().toISOString().slice(0, 7)}-01`);
  return Number(row?.total ?? 0);
}

/** Without a saved key, the SDK uses the environment or the `ant` sign-in. */
export function connectClaude(store: Store, key: string | null): Claude | null {
  if (key) return new Claude(store, new Anthropic({ apiKey: key }));
  return process.env.ANTHROPIC_AUTH_TOKEN || process.env.USE_CLAUDE ? new Claude(store) : null;
}

/** Asks for the list of models, which costs nothing. It throws if the key is not valid. */
export async function checkKey(key: string): Promise<void> {
  try {
    await new Anthropic({ apiKey: key }).models.list({ limit: 1 });
  } catch (error) {
    throw explain(error);
  }
}

export interface Ask<S extends z.ZodType> {
  step: string;
  system: string;
  input: string;
  schema: S;
  effort?: "low" | "medium" | "high";
}

/** The only place in the app that calls the Claude API. */
export class Claude {
  private readonly client: Anthropic;
  private readonly store: Store;

  constructor(store: Store, client = new Anthropic()) {
    this.store = store;
    this.client = client;
  }

  async ask<S extends z.ZodType>({ step, system, input, schema, effort = "medium" }: Ask<S>): Promise<z.infer<S>> {
    const limit = this.store.settings().monthlyLimitUsd;
    if (spentThisMonth(this.store) >= limit) {
      throw new Refused(`The monthly limit of $${limit} for Claude is used. Change it in Setup to continue.`);
    }
    try {
      const response = await this.client.beta.messages.create({
        model: MODEL,
        max_tokens: 16_000,
        system,
        messages: [{ role: "user", content: input }],
        output_config: { effort, format: betaZodOutputFormat(schema) },
        // If a safety filter stops the request, the API tries again with another model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      const { input_tokens, output_tokens } = response.usage;
      this.store.insert("usage", {
        step,
        model: response.model,
        inputTokens: input_tokens,
        outputTokens: output_tokens,
        costUsd: costUsd(response.model, input_tokens, output_tokens),
        createdAt: new Date().toISOString(),
      });
      // `messages.parse` throws before the cost is recorded, so this code reads the answer itself.
      if (response.stop_reason !== "end_turn") {
        throw new Refused(STOPPED[response.stop_reason ?? ""] ?? "Claude did not finish its answer. Try again.");
      }
      // If a second model took over, only the text after the change is its answer.
      const start = response.content.findLastIndex((block) => block.type === "fallback") + 1;
      const answer = response.content.slice(start).map((block) => (block.type === "text" ? block.text : "")).join("");
      const parsed = schema.safeParse(JSON.parse(answer));
      if (!parsed.success) throw new Refused(STOPPED.schema_enforcement_failed!);
      return parsed.data;
    } catch (error) {
      throw explain(error);
    }
  }
}

const STOPPED: Record<string, string> = {
  refusal: "Claude declined this request. Check the source text, then try again.",
  max_tokens: "The answer was too long and was cut off. Remove a source, then try again.",
  schema_enforcement_failed: "Claude's answer did not have the correct format. Try again.",
};

function explain(error: unknown): unknown {
  if (error instanceof Refused) return error;
  if (error instanceof Anthropic.AuthenticationError) return new Refused("The Claude key or sign-in is not valid.");
  if (error instanceof Anthropic.RateLimitError) return new Refused("Claude is limiting requests. Wait a minute, then try again.");
  if (error instanceof Anthropic.APIConnectionError) return new Refused("The Claude API did not answer. Check the network connection.");
  if (error instanceof Anthropic.APIError) return new Refused(`The Claude API returned an error: ${error.message}`);
  if (error instanceof SyntaxError) return new Refused(STOPPED.schema_enforcement_failed!);
  if (error instanceof Anthropic.AnthropicError) return new Refused(`The Claude API could not be used: ${error.message}`);
  return error;
}
