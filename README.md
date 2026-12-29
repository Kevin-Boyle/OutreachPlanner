# Outreach planner

Outreach planner helps inside sales teams at professional services firms decide who to contact, what to offer them and what to say. It takes a team from a target industry to a finished campaign: the buyers in that industry, the problems they have, the offerings that fit, the people to write to first, and a draft for each of them based on what their company has published.

It runs on your own computer, works without an AI key, and uses Claude when you add one.

![A match for a patient access leader, with the quoted sentence marked in the hospital's strategic plan](docs/match-and-source.png)

*An offering matched to a role at an invented hospital system. The sentence that supports the match is marked in the hospital's own plan.*

## Why it exists

An inside sales rep at a services firm sells for the whole firm. That can mean data, cloud, AI and strategy work, several technology partners, and offerings that only make sense in one industry. The same rep may write to a hospital's head of nursing in the morning and a bank's head of operations in the afternoon. Those two people have different problems, use different words and buy for different reasons.

The knowledge that makes a message relevant is spread across the firm. Practice leaders know the offerings. Client teams know the industry. The company's own priorities are in its annual report, strategic plan and news. Somebody has to put these together before a campaign can start: which companies, which roles, what those roles struggle with, which offering helps, and why it matters now.

If the rep has to ask the experts for all of that, each campaign waits for people who are busy with client work. If the rep goes ahead without it, everybody on the list gets the same general message.

Outreach planner does that preparation with the rep. It proposes the personas, the problems, the offerings and the messages. The rep corrects them and decides what goes out. What the team learns stays in the tool, so the next campaign in that industry starts from it.

## Who it is for

- **Inside sales and business development reps**, who plan campaigns and write to people who do not know the firm yet.
- **Sales managers**, who want to see which industries, roles and offerings the team is working on, and what gets replies.
- **Practice and partner leaders**, who want their offerings, and the ones they sell with partners, taken to the right buyers.

It is built around professional services. A product company can use it too: one setting changes practice areas to product lines and offerings to products.

## How it works

| Step | What you do | What the planner does |
| --- | --- | --- |
| 1. Choose an industry | Write "I focus on healthcare providers" | Shows who buys there, their job titles, what makes their work hard and where you can help |
| 2. Describe what you sell | Write one sentence for each offering | Drafts the offering, places it in a practice area and proposes who has the problem |
| 3. Learn about a company | Add filings, plans or news | Finds priorities and recent events, each with the sentence it came from |
| 4. Match | Accept or reject | Links offerings to roles at that company, and gives the case against each match |
| 5. Choose people | Import a CSV file | Finds each person's persona, and ranks people by fit, timing and influence |
| 6. Plan the campaign | Choose the touches, their days and who starts when | Divides people into batches, dates every touch and shows all of them on a calendar |
| 7. Write | Edit and approve | Drafts emails, LinkedIn messages and call notes, with a source for each claim about the company |
| 8. Follow up | Send, and record what happened | Shows what is due, stops when somebody replies, and reports what worked |

### Find out who buys

A persona is a broad role, such as IT leader, with the job titles it covers: chief information officer, vice president of IT, director of IT. Each industry has its own list. **Who am I missing?** suggests roles that you have not covered, and each persona says where it came from and whether you have checked it.

![Personas for healthcare providers, with suggestions for the ones that are missing](docs/personas.png)

Ten industries have a first set of personas. For any other one, Claude writes the set, or you begin with roles that most companies have. If you have no key but use Claude or another chat, the planner writes the question for you to copy and reads the answer that you paste back.

The comparison puts the same kind of role side by side across industries, which helps when a rep moves from one industry to another.

![Four personas of one kind, compared across industries](docs/compare-personas.png)

### Organize what the firm sells

Offerings sit in practice areas, and a practice area can contain smaller ones, such as Cloud inside Technology. Each offering shows the practice it comes from and any partner you sell it with. An offering can be for every industry, a group of industries or only one. A coverage table shows which industries and roles have nothing yet.

![Offerings in their practice areas, with the partner for each one](docs/offerings.png)

A new offering starts from one sentence.

![An offering drafted from one sentence, with the persona that has the problem](docs/new-offering.png)

### Turn a list of people into a plan

Import people from a CSV file, and check the persona and the suggested offering for each one before anything is saved. If you have research on the company, the offering comes from that research. When you correct a job title, the planner remembers it for the next file.

![People from a file, each with a persona and an offering](docs/import.png)

### Plan a campaign with as many touches as you want

A touch is one planned contact: an email, a LinkedIn invitation or message, a phone call, or anything else, such as a letter. Start from a ready plan or from nothing, then add touches and set the day for each one. The planner can write a text for each person, or you can write one text for everybody with the person's name and company filled in.

![The touches of a campaign, each with its day, channel and purpose](docs/touches.png)

Then add people and say how many start together. Forty people in batches of ten, one week apart, is one step. You see the dates before you add anybody.

![Ten people divided into three batches, with the start and the last touch of each one](docs/add-people.png)

Each batch shows every person and every touch: what is done, what is ready, what needs a review and what has no text yet. You can move a batch before it starts, move one person to another batch, and pause or stop a batch.

![Batches with one row for each person and one column for each touch](docs/batches.png)

The calendar shows when batches start and what is planned for each day. You can export it as a file for Google Calendar, Outlook or Apple Calendar.

![The calendar, with the start of each batch and the planned touches](docs/calendar.png)

You can change a plan while people are in the middle of it:

- **A new touch** goes to everybody who has not passed its day. People who finished without a reply continue. People who are past that day do not get it.
- **A new day for a touch** moves only what is not sent. A date that you set by hand for one person stays, and nothing moves into the past.
- **A removed touch** disappears for everybody who did not receive it. What was sent stays in the history.
- **A new text** replaces only drafts that nobody edited or approved.

### Write messages that show their source

Each draft lists its claims about the company with the quotes behind them. A message cannot be approved if a quote is not in its source, or if it has a written number that no quote supports.

![A draft email with three claims and the quote behind each one](docs/draft.png)

### See what works

The report compares replies by reason to write, length of email, offering and role. It separates what works across industries from what works in only one, and says when there are too few people to know.

![The report, with replies by month and the lessons from two industries](docs/report.png)

## Where the project stands

This is a working application with invented sample data. No company has used it for real outreach yet. The parts that need Claude are tested only against simulated answers, and connecting a real mailbox has not been tested. The credential store is tested on Linux, and not yet on Mac or Windows. Without Claude, matching uses keywords and is weak: it chose correctly in 3 of 10 test cases. The personas and industry notes were written from general knowledge, and no expert has checked them, so treat them as a first draft.

## Try it

You need Node 22.13 or later.

```sh
git clone https://github.com/Kevin-Boyle/OutreachPlanner.git
cd OutreachPlanner
npm install
npm start
```

Open http://localhost:4100. An invented firm loads on the first start, with companies, people and a year of results.

A good path through the sample:

1. Open **Personas**, write "I focus on healthcare providers", and select **Suggest personas** to see who is missing.
2. Open **Companies** and then **Juniper Ridge Children's**. Its sources are saved, but nobody has researched it. Select **Research this company**.
3. Read the proposed matches, and select a quote to see it in the source. Accept the match for the patient access leader. Look carefully at the one for the nursing leader: the keyword search proposes it because the report mentions nurse turnover, but the report says turnover is at its lowest ever. Reject it.
4. Open **People**. Odalys Fennimore is now ready. Open **Details** to see how the score is made, and add them to a campaign.
5. Review the drafts. Add a sentence with a number that is not in any source, and see that approval is blocked.
6. Open **Campaigns** and start a new one for Patient access redesign. Add a touch, select **Add people**, choose ten and put four in each batch.
7. Add another touch after that, and see who gets it. Then open **Calendar**.
8. Open **Report** to see what worked in a year of invented results.

## Use Claude

Without a key, research uses keywords and drafts use templates. With Claude, the app reads the text and writes the drafts.

Sign in with the [`ant` command](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart), which needs no key, or save an API key:

```sh
ant auth login             # then copy .env.example to .env and set USE_CLAUDE=1
npm run connect claude     # or: asks for a key, checks it and saves it
```

The key goes to the credential store of your computer, not to a file. The default model is Claude Opus 5.6, which requires 30-day data retention. If a safety filter stops a request, the API can answer with another Claude model. The app records the cost of each request and stops at a monthly limit that you set.

The company text, your offerings, your personas with your notes, and the name and title of each person go to the Claude API. When you import a file, the job titles that no persona lists also go there, without the names. Email addresses do not.

## Connect your email

The app can send approved email from your own account and find the replies. Without this, you copy the text and record what you sent.

```sh
npm run connect mail
```

The command asks for your address and password in the terminal, checks the sign-in, and saves both in the credential store of your computer. What you type for the password does not appear on the screen.

For Gmail, turn on 2-step verification and make an [app password](https://support.google.com/accounts/answer/185833) first. An app password gives access to the whole mailbox, and you can cancel it at any time in your Google account. For another provider, the command asks for the SMTP and IMAP servers. Some companies turn off this kind of access, so ask your administrator if the sign-in fails. Microsoft 365 [does not accept a password from an app that reads mail](https://learn.microsoft.com/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online), so it does not work with this app yet.

- An email leaves only when you select **Send now** on a message that you approved. Nothing is sent on a schedule.
- While the app is open, it reads new mail every ten minutes. It saves only mail that answers one of your messages, and it does not change your inbox.
- A reply stops the sequence at once, and you say what the reply means. "No thanks", "unsubscribe" and similar replies are obeyed without you.
- If the connection breaks at the moment of sending, the app does not guess. It asks you to look in your Sent folder, so nobody gets the same email twice.

## Security

The app is made for one person on their own computer.

- **Passwords and keys** are in the Mac Keychain, the Windows Credential Manager or the Linux system keyring. They are never in a file, in the database or in the browser. `npm run connect` shows what is connected, and `npm run connect remove mail` removes it. Other programs that run under your user account can possibly read the credential store too.
- **An older version kept them in `.env`.** The app no longer reads them from there. `npm run connect move` puts them in the credential store and deletes the lines from the file.
- **On a computer without a credential store,** a password manager or a server can supply `ANTHROPIC_API_KEY`, `MAIL_USER` and `MAIL_PASSWORD` as environment variables for one run.
- **Access.** The app has no sign-in. It accepts connections only from the same computer, and refuses requests from other websites. Other people who use the same computer at the same time can open it. Do not put it on a server or open its port to a network.
- **Your data** is in `data/planner.db`, which only your user account can read. The file is not encrypted, so turn on disk encryption, such as FileVault or BitLocker.
- **Text from other people,** such as reports, headlines and imported files, is marked as untrusted when it goes to Claude. This lowers the risk that hidden instructions change a draft, but does not remove it. Read each message before you approve it. A link in a draft gives a warning.

To report a security problem, open an issue that asks for a private contact. Do not describe the problem in the issue.

## How it decides

### Evidence

Sources are stored as numbered passages. For each statement, Claude must return a passage number and an exact quote. The code compares the quote with the passage and discards the item if the words are not there. This proves that the source contains the sentence. It does not prove that the conclusion is right, so each match also shows the case against it, and a person accepts or rejects it.

### Ranking

The score is arithmetic, and the same inputs always give the same result. The default weights are 35 for offering fit, 25 for a recent reason to write, 20 for influence, 10 for relationship and 10 for reachability. Some people are held back whatever their score: those who opted out, said no, are already in a sequence, or were contacted recently.

![The ranked list of people, with the five parts of one score](docs/people.png)

### Drafts and approval

Each message lists its claims with their quotes. Approval is blocked if a quote is not in its source, or if the message has a written number that no quote supports. A number in words ("six hospitals") is not checked. Common cold-email phrases and near-copies give a warning.

You approve the exact text and the exact recipient. A change to either one removes the approval.

### News

The app searches the last 60 days of headlines for a company's name, and Form 8-K filings if you add its SEC number. You decide which headline is a reason to write, and for which match. A person who did not answer an earlier sequence comes back to the list only when there is a newer event.

### Learning

New drafts use your last four edits and the last four messages that got a positive reply, as examples of style. They also get the lessons from the report.

The industry in the menu limits every list to that industry and the ones inside it. Companies and people have a location, and the map shows how many are in each state. If a person's own location is not known, the app uses the company's location and says so.

### What works

The report compares four things inside each industry: the reason to write, the length of the first email, the offering, and the kind of role. It then compares the results between industries, and separates three kinds of lesson: what works in more than one industry, what works in only one, and what worked in one but has too few people in another to know. A mix of industries is never compared as one group, because that can hide a pattern or make a false one.

A group needs 20 people. The app reports a difference only if the 95% ranges of the two rates do not overlap. That is a strict test, so it can miss a real but small difference. It also cannot show the cause: if short emails went mostly to one kind of role, the role can be the reason. The first emails of the last 14 days are left out until there is a reply.

### Replies

A reply stops the remaining touches and pauses messages to colleagues at the same company. An opt-out stops all contact at once.

### Conversations with Claude

You can develop a persona, an offering or an industry in a conversation. Claude suggests changes, and you accept, edit or leave out each one. Each suggestion says if it comes from you, from your saved research, or from general knowledge that you must check. The code compares the words with what you said or saved, so Claude cannot present a guess as your own statement. It never suggests proof, because only you know which results are true. Without a key, the planner asks fixed questions and puts your answers in the right fields.

## What it does not do

- It does not send anything on its own.
- It does not automate LinkedIn or phone calls. The planner tells you when they are due, and you do them.
- It does not know public holidays. It plans on every weekday, so move a touch that falls on one.
- The calendar export is a copy. If the plan changes, export it again.
- It does not find contacts. You add them by hand or from a CSV file.
- It has no sign-in. It answers only requests from your own computer, and your data stays in `data/planner.db`.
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

`src/server/workflow.ts` has the steps and the rules. `campaigns.ts` has the touches and the batches. `engine-claude.ts` and `engine-local.ts` do the same jobs, research, matching, drafting and developing personas, and the workflow checks the output of both in the same way.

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
