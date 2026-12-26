import { Store } from "../src/server/db.ts";
import type { Engine } from "../src/server/engine.ts";
import { LocalEngine } from "../src/server/engine-local.ts";
import { loadPacks, loadSample } from "../src/server/seed.ts";
import { Workflow } from "../src/server/workflow.ts";

export function sample(engine: Engine = new LocalEngine()) {
  const store = new Store(":memory:");
  loadPacks(store);
  loadSample(store);
  return { store, workflow: new Workflow(store, engine) };
}
