# Development

[Back to the README](../README.md)

## Code

```
packs/          one file for each industry in the sample, and the wider industries in sectors.yaml
packs/starters/ personas for six more industries, extra roles, and roles that most companies have
sample/         the invented firm, companies, campaigns and past results
evals/          matching cases and the script that scores them
src/shared/     types that the server and the web app share
src/server/     database, workflow, ranking, checks, mail, news, Claude and data sources
src/web/        React screens
tests/
```

`src/server/workflow.ts` has the steps and the rules. `campaigns.ts` has the touches and the batches. `engine-claude.ts` and `engine-local.ts` do the same jobs, research, matching, drafting and developing personas, and the workflow checks the output of both in the same way.

```sh
npm test
npm run typecheck
npm run dev     # reloads when you change a file, at http://localhost:5173
```

## How well does matching work?

Ten short cases each have a text, a role and the right offering, or none. They were written for this test.

```sh
npm run connect claude   # once, to save a key
npm run eval
```

The test first runs the keyword version, which is free. Then it shows the likely cost of the Claude version and asks before it starts. It saves the answers and Claude's reasons in `evals/results/`. The file has no key in it.

| Engine | Correct |
| --- | --- |
| Keywords | 3 of 10 |
| Claude | Not measured yet |

An answer of "none" for every case would get 5 of 10, so a useful result has to be clearly above that. The keyword version fails in two ways. It misses needs that are described in other words, and it proposes an offering when the text says the problem is already solved. The five "none" cases exist for that second failure. Ten cases are enough to compare two versions, but too few to state an accuracy.

## Next

1. Measure the matching with Claude, and improve it.
2. Find contacts through a data provider, with the source and the check date of each address.
3. Suggest what a reply means, for you to confirm.
4. Compare the subject lines and the days of the week, when there are enough results.
