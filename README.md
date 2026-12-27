# Outreach planner

A consultant who wants to win work from a hospital system or a bank has to answer four questions before writing a single email. What is going on at this organization? Which of our offerings fits, and for whom? Who should I write to first? What can I honestly say?

This app works through those questions in order. It reads what a company has published, matches the firm's offerings to roles at that company, ranks the people, drafts a short sequence of messages, and sends each one after you approve it. Each statement about the company links to the sentence it came from.

![A match for the patient access leader, with the quoted sentence marked in the hospital's strategic plan](docs/match-and-source.png)

## Try it

You need Node 22.13 or later.

```sh
npm install
npm start
```

Open http://localhost:4100. The sample firm, companies and people load on the first start, and no key is needed. Everything in the sample is invented.

A good path through the sample:

1. Open **Personas**, write "I focus on healthcare providers", and select **Suggest personas** to see who is missing.
2. Open **Juniper Ridge Children's**. Its sources are saved, but nobody has researched it. Select **Research this company**.
3. Read the proposed matches. Select a quote to see it in the source. Accept the match for the patient access leader. Look carefully at the one for the chief nursing officer: the keyword search proposes it because the report mentions nurse turnover, but the report says turnover is at its lowest ever. Reject it.
4. Open **People**. Odalys Fennimore is now ready. Open **Details** to see how the score is made, and add them to a campaign.
5. Review the four drafts. Add a sentence with a number that is not in any source, and see that approval is blocked.
6. Approve the messages, and find them in **Calendar**.
7. Open **Report** to see what worked in a year of invented results. Then choose one industry in the menu.

## Find out who buys, and what to offer them

**Personas** is the first place to work. Write a sentence such as "I focus on healthcare providers". The app shows who works in that industry, what makes their work hard, and where you can help. A persona is a wide role, such as IT leader, with the job titles that it covers below it: chief information officer, vice president of IT, director of IT. Each industry has its own list, and each persona says where it came from and whether you have checked it.

![The personas of one industry, with a suggestion list for the ones that are missing](docs/personas.png)

**Who am I missing?** compares your list with what the app knows. Without a key, that is a set of extra roles for four industries and a set of roles that most companies have. With Claude, it uses your example companies and what you sell. If you have no key but use Claude or another chat, the app writes the question for you to copy, and reads the answer that you paste back.

Ten industries have a first set of personas. For any other one, Claude writes the set, or you begin with the common roles.

**Offerings** start from one sentence about what you do. The app drafts the name and the problem, chooses the practice area, and proposes which personas have that problem and why. You change what is wrong and save.

![An offering drafted from one sentence, with the persona that has the problem](docs/new-offering.png)

They are in practice areas, and a practice area can contain smaller ones, such as Cloud inside Technology. Each offering shows its practice area and partner, and you can group the list by practice area, partner or industry. Each offering is for every industry, for a wider industry with everything in it, or for single industries. It is also for kinds of role, such as Finance, or for single personas. A kind of role covers new industries too, so you do not need to change the offering when you add one. The coverage table shows which industries and personas have nothing yet.

If you sell products, change **What you sell** in Setup. Practice areas become product lines, and offerings become products. The records stay the same. With only one product line, the list of lines disappears.

![Offerings in their practice areas, with the partner for each one](docs/offerings.png)

**Partners** are separate from practice areas, because a firm can have a team for a partner's software and also sell with that partner. Each joint offering says what you do, what the partner does, and if it is an idea, agreed or already sold. When a company's own documents name a partner, the match shows it with the sentence.

**Industries** have levels. Healthcare and life sciences contains providers, payers and pharmacy benefit managers, and each of them has its own pressures and personas.

**People** can come from a CSV file. Before anything is saved, you see a persona for each person from the job title, and the offerings that fit. If you have research on the company, the offering comes from that research. If no persona has the title, the app can propose one to add. When you correct a title, the app remembers it for the next file.

![People from a file, each with a persona and an offering](docs/import.png)

**The comparison** puts the same kind of role side by side across industries.

![Four personas of one kind, compared across industries](docs/compare-personas.png)

You can develop a persona, an offering or an industry in a conversation with Claude. It suggests changes, and you accept, edit or leave out each one. Each suggestion says if it comes from you, from your saved research, or from general knowledge that you must check. The code compares the words with what you said or saved, so Claude cannot present a guess as your own statement. It never suggests proof, because only you know which results are true. Without a key, the app asks fixed questions and puts your answers in the right fields.

The personas in `packs/` were written from general knowledge, and no expert in each industry has checked them. Treat them as a first draft.

## Use Claude

Without a key, research uses keywords and drafts use templates. With Claude, the app reads the text and writes the drafts.

```sh
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
cp .env.example .env
```

If you sign in with `ant`, set `USE_CLAUDE=1` in `.env`. The default model is Claude Opus 5.6, which requires 30-day data retention. If a safety filter stops a request, the API can answer with another Claude model. The app records the cost of each request and stops at a monthly limit that you set.

The company text, your offerings, your personas with your notes, and the name and title of each person go to the Claude API. When you import a file, the job titles that no persona lists also go there, without the names. Email addresses do not.

## Connect your email

The app can send approved email from your own account and find the replies. Without this, you copy the text and record what you sent.

For Gmail, turn on 2-step verification, make an [app password](https://support.google.com/accounts/answer/185833), and put both values in `.env`:

```sh
MAIL_USER=you@yourfirm.example
MAIL_PASSWORD=your app password
```

For another provider, also set the SMTP and IMAP hosts. Some companies turn off this kind of access, so ask your administrator if the sign-in fails.

- An email leaves only when you select **Send now** on a message that you approved. Nothing is sent on a schedule.
- While the app is open, it reads new mail every ten minutes. It saves only mail that answers one of your messages, and it does not change your inbox.
- A reply stops the sequence at once, and you say what the reply means. "No thanks", "unsubscribe" and similar replies are obeyed without you.
- If the connection breaks at the moment of sending, the app does not guess. It asks you to look in your Sent folder, so nobody gets the same email twice.

## What the app decides, and how

**Evidence.** Sources are stored as numbered passages. For each statement, Claude must return a passage number and an exact quote. The code compares the quote with the passage and discards the item if the words are not there. This proves that the source contains the sentence. It does not prove that the conclusion is right, so each match also shows the case against it, and a person accepts or rejects it.

**Ranking.** The score is arithmetic, and the same inputs always give the same result. The default weights are 35 for offering fit, 25 for a recent reason to write, 20 for influence, 10 for relationship and 10 for reachability. Some people are held back whatever their score: those who opted out, said no, are already in a sequence, or were contacted recently.

![The ranked list of people, with the five parts of one score](docs/people.png)

**Drafts.** Each message lists its claims with their quotes. Approval is blocked if a quote is not in its source, or if the message has a written number that no quote supports. A number in words ("six hospitals") is not checked. Common cold-email phrases and near-copies give a warning.

**Approval.** You approve the exact text and the exact recipient. A change to either one removes the approval.

**News.** The app searches the last 60 days of headlines for a company's name, and Form 8-K filings if you add its SEC number. You decide which headline is a reason to write, and for which match. A person who did not answer an earlier sequence comes back to the list only when there is a newer event.

**Learning.** New drafts use your last four edits and the last four messages that got a positive reply, as examples of style. They also get the lessons from the report.

**Industries.** The industry in the menu limits every list to that industry and the ones inside it. Companies and people have a location, and the map shows how many are in each state. If a person's own location is not known, the app uses the company's location and says so.

**What works.** The report compares four things inside each industry: the reason to write, the length of the first email, the offering, and the kind of role. It then compares the results between industries, and separates three kinds of lesson: what works in more than one industry, what works in only one, and what worked in one but has too few people in another to know. A mix of industries is never compared as one group, because that can hide a pattern or make a false one.

A group needs 20 people. The app reports a difference only if the 95% ranges of the two rates do not overlap. That is a strict test, so it can miss a real but small difference. It also cannot show the cause: if short emails went mostly to one kind of role, the role can be the reason. The first emails of the last 14 days are left out until there is a reply.

![The report, with replies by month and the lessons from two industries](docs/report.png)

**Replies.** A reply stops the remaining steps and pauses messages to colleagues at the same company. An opt-out stops all contact at once.

![A draft email with three claims and the quote behind each one](docs/draft.png)

## What it does not do

- It does not send anything on its own.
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
| [SEC EDGAR](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) | Business and results sections of the latest 10-K, and the head office | None. The SEC asks you to identify yourself: set `SEC_USER_AGENT` in `.env` to a name and an email address |
| [ProPublica Nonprofit Explorer](https://projects.propublica.org/nonprofits/api) | Up to five years of Form 990 figures, and the head office | None |
| [GDELT](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/) | Headlines from the last 60 days. The search sends the company name | None |
| Pasted text | Plans, news, annual reports | None |

## Change it for your firm

- **Offerings, partners, industries and personas:** their pages in the app. A record that you change there is yours, and an update does not replace it.
- **Your name, limits and weights:** the Setup page.
- **Another industry with events and topics:** copy a file in `packs/`, change it, and start the app again. Events and topics tell the research step what to look for.
- **An update:** stop the app, run `git pull`, `npm install` and `npm start`. Your data stays.
- **An empty start:** run `npm run reset -- --yes`, then start with `SAMPLE=0 npm start`.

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

`src/server/workflow.ts` has the steps and the rules. `engine-claude.ts` and `engine-local.ts` do the same jobs, research, matching, drafting and developing personas, and the workflow checks the output of both in the same way.

```sh
npm test
npm run typecheck
npm run dev     # reloads when you change a file, at http://localhost:5173
```

## Next

1. Find contacts through a data provider, with the source and the check date of each address.
2. Suggest what a reply means, for you to confirm.
3. Compare the subject lines and the days of the week, when there are enough results.

MIT licence.
