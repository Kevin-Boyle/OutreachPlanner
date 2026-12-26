import { rmSync } from "node:fs";
import { join } from "node:path";

// Deletes the database. The next start loads the packs and the sample again.
if (!process.argv.includes("--yes")) {
  console.log("This deletes all companies, people and campaigns in data/planner.db. To continue: npm run reset -- --yes");
  process.exit(1);
}
for (const suffix of ["", "-wal", "-shm"]) rmSync(join(import.meta.dirname, `../../data/planner.db${suffix}`), { force: true });
console.log("Deleted. Run `npm start` to load the sample again.");
