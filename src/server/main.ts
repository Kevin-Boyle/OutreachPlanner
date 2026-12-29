import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { upgradeCampaigns } from "./campaigns.ts";
import { checkInbox, createApi } from "./api.ts";
import { Claude, MODEL, claudeIsConfigured } from "./claude.ts";
import { Store } from "./db.ts";
import { ClaudeEngine } from "./engine-claude.ts";
import { LocalEngine } from "./engine-local.ts";
import { ServerMailbox, mailConfig } from "./mail.ts";
import { loadHistory, loadPacks, loadSample, upgradeCatalog } from "./seed.ts";
import { Watch } from "./watch.ts";
import { Workflow } from "./workflow.ts";

const root = join(import.meta.dirname, "../..");

const store = new Store(process.env.DATABASE ?? join(root, "data/planner.db"));
const isNew = store.all("industries").length === 0;
store.transaction(() => loadPacks(store));
if (isNew && process.env.SAMPLE !== "0") {
  loadSample(store);
  loadHistory(store);
}
upgradeCatalog(store);
upgradeCampaigns(store);
const engine = claudeIsConfigured() ? new ClaudeEngine(new Claude(store)) : new LocalEngine();

const workflow = new Workflow(store, engine);
const config = mailConfig();
const mailbox = config ? new ServerMailbox(config) : null;
const watch = new Watch(store);

const app = new Hono();
app.route("/", createApi(workflow, { mailbox, watch }));
app.use("*", serveStatic({ root: join(root, "dist") }));
app.get("*", serveStatic({ path: join(root, "dist/index.html") }));

const port = Number(process.env.PORT || 4100);
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
  console.log(`Outreach planner: http://localhost:${port}`);
  console.log(engine.name === "claude" ? `Research and drafts: ${MODEL}` : "Research and drafts: keyword search and templates (no Claude key is set)");
  console.log(mailbox ? `Mail: ${mailbox.address}. Nothing is sent until you select Send.` : "Mail: not connected");
});

const INBOX_MINUTES = 10;
const DAY_MS = 86_400_000;

/** Work that repeats while the program is open. It reads the inbox and looks for news. It never sends. */
async function background(): Promise<void> {
  try {
    if (mailbox) await checkInbox(workflow, mailbox);
    const last = store.note("watch");
    if (store.settings().watchDaily && (!last || Date.now() - Date.parse(last) > DAY_MS)) await watch.check();
  } catch (error) {
    console.error(`Background check: ${(error as Error).message}`);
  }
  setTimeout(background, INBOX_MINUTES * 60_000);
}
void background();
