import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { createApi } from "./api.ts";
import { Claude, MODEL, claudeIsConfigured } from "./claude.ts";
import { Store } from "./db.ts";
import { ClaudeEngine } from "./engine-claude.ts";
import { LocalEngine } from "./engine-local.ts";
import { loadPacks, loadSample } from "./seed.ts";
import { Workflow } from "./workflow.ts";

const root = join(import.meta.dirname, "../..");

const store = new Store(process.env.DATABASE ?? join(root, "data/planner.db"));
if (store.all("industries").length === 0) {
  store.transaction(() => loadPacks(store));
  if (process.env.SAMPLE !== "0") loadSample(store);
}
const engine = claudeIsConfigured() ? new ClaudeEngine(new Claude(store)) : new LocalEngine();

const app = new Hono();
app.route("/", createApi(new Workflow(store, engine)));
app.use("*", serveStatic({ root: join(root, "dist") }));
app.get("*", serveStatic({ path: join(root, "dist/index.html") }));

const port = Number(process.env.PORT || 4100);
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
  console.log(`Outreach planner: http://localhost:${port}`);
  console.log(engine.name === "claude" ? `Research and drafts: ${MODEL}` : "Research and drafts: keyword search and templates (no Claude key is set)");
});
