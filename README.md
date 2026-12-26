# Outreach planner

A consultant who wants to win work from a hospital system has to answer four questions before writing a single email. What is going on at this organization? Which of our offerings fits, and for whom? Who should I write to first? What can I honestly say?

This app works through those questions in order. It reads what a company has published, matches the firm's offerings to roles at that company, ranks the people, and drafts a short sequence of messages. Each statement about the company links to the sentence it came from.

![A match for the patient access leader, with the quoted sentence marked in the hospital's strategic plan](docs/match-and-source.png)

## Try it

You need Node 22.13 or later.

```sh
npm install
npm start
```

Open http://localhost:4100. The sample firm, companies and people load on the first start, and no key is needed. Everything in the sample is invented.

A good path through the sample:

1. Open **Juniper Ridge Children's**. Its sources are saved, but nobody has researched it. Select **Research this company**.
2. Read the proposed matches. Select a quote to see it in the source. Accept the match for the patient access leader. Look carefully at the one for the chief nursing officer: the keyword search proposes it because the report mentions nurse turnover, but the report says turnover is at its lowest ever. Reject it.
3. Open **People**. Odalys Fennimore is now ready. Open **Details** to see how the score is made, and add them to a campaign.
4. Review the four drafts. Add a sentence with a number that is not in any source, and see that approval is blocked.
5. Approve the messages, and find them in **Calendar**.

## Use Claude

Without a key, research uses keywords and drafts use templates. With Claude, the app reads the text and writes the drafts.

```sh
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
cp .env.example .env
```

If you sign in with `ant`, set `USE_CLAUDE=1` in `.env`. The default model is Claude Opus 5.6, which requires 30-day data retention. If a safety filter stops a request, the API can answer with another Claude model. The app records the cost of each request and stops at a monthly limit that you set.

The company text, your offerings and the name and title of each person go to the Claude API. Email addresses do not.

## What the app decides, and how

**Evidence.** Sources are stored as numbered passages. For each statement, Claude must return a passage number and an exact quote. The code compares the quote with the passage and discards the item if the words are not there. This proves that the source contains the sentence. It does not prove that the conclusion is right, so each match also shows the case against it, and a person accepts or rejects it.

**Ranking.** The score is arithmetic, and the same inputs always give the same result. The default weights are 35 for offering fit, 25 for a recent reason to write, 20 for influence, 10 for relationship and 10 for reachability. Some people are held back whatever their score: those who opted out, said no, are already in a sequence, or were contacted recently.

![The ranked list of people, with the five parts of one score](docs/people.png)

**Drafts.** Each message lists its claims with their quotes. Approval is blocked if a quote is not in its source, or if the message has a written number that no quote supports. A number in words ("six hospitals") is not checked. Common cold-email phrases and near-copies give a warning.

**Approval.** You approve the exact text and the exact recipient. A change to either one removes the approval.

**Replies.** A reply stops the remaining steps and pauses messages to colleagues at the same company. An opt-out stops all contact at once.

![A draft email with three claims and the quote behind each one](docs/draft.png)

## What it does not do

- It does not send. You copy the approved text or open it in your mail app, then record that you sent it.
- It does not automate LinkedIn. Those steps are yours to do by hand.
- It does not find contacts. You add them by hand or from a CSV file.
- It has no sign-in. It answers only requests from your own computer, and all data stays in `data/planner.db`.
- It is not legal advice. The app adds a postal address and an opt-out line to each email, but you are responsible for the rules that apply to you.

## How well does matching work?

`npm run eval` runs ten short cases in which a person has chosen the right offering, or none.

| Engine | Correct |
| --- | --- |
| Keywords | 3 of 10 |
| Claude | Not measured yet |

The keyword version fails in two ways. It misses needs that are described in other words, and it proposes an offering when the text says the problem is already solved. The five "none" cases exist for that second failure. Ten cases are enough to compare two versions, but too few to state an accuracy.

## Public data

| Source | What it gives | Key |
| --- | --- | --- |
| [SEC EDGAR](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) | Business and results sections of the latest 10-K | None. The SEC asks you to identify yourself: set `SEC_USER_AGENT` in `.env` to a name and an email address |
| [ProPublica Nonprofit Explorer](https://projects.propublica.org/nonprofits/api) | Up to five years of Form 990 figures | None |
| Pasted text | Plans, news, annual reports | None |

## Change it for your firm

- **Offerings, your name, limits and weights:** the Setup page.
- **Another industry:** copy `packs/healthcare-providers.yaml`. A pack has the pressures, roles, titles and events of one industry.
- **An empty start:** run `npm run reset -- --yes`, then start with `SAMPLE=0 npm start`.

## Code

```
packs/          one file for each industry
sample/         the invented firm, companies and campaigns
evals/          matching cases and the script that scores them
src/shared/     types that the server and the web app share
src/server/     database, workflow, ranking, checks, Claude and data sources
src/web/        React screens
tests/
```

`src/server/workflow.ts` has the steps and the rules. `engine-claude.ts` and `engine-local.ts` do the same three jobs, research, matching and drafting, and the workflow checks the output of both in the same way.

```sh
npm test
npm run typecheck
npm run dev     # reloads when you change a file, at http://localhost:5173
```

## Next

1. Send approved email from Gmail or Outlook, and detect replies.
2. Watch news and new filings, and tell you when there is a new reason to write.
3. Compare results by offering, role and message type when there are enough replies to compare.

MIT licence.
