# Outreach planner

Outreach planner helps an inside sales rep at a professional services firm prepare a campaign. You choose an industry and bring a list of people. It works out who matters at each company, which of your firm's services could help them, and what to write, based on what the company has published about its own plans.

It runs on your own computer. You approve every message, and nothing goes out until you select Send.

![A service matched to a role at a hospital system. The sentence that supports the match is marked in the hospital's strategic plan.](docs/match-and-source.png)

*The planner suggests a service for the patient access leader at a hospital system. It shows why this role would care, the case against the match, and the sentence in the hospital's plan that supports it. All companies and people in these pictures are invented.*

## Why it exists

An inside sales rep at a services firm sells many different things to very different people. The morning's list may be heads of nursing at hospitals, and the afternoon's may be heads of operations at banks. Each group has its own problems and its own words for them.

A good first message needs three pieces of knowledge: what the firm offers, how the industry works, and what this company is trying to do right now. Practice leaders have the first, client teams have the second, and the third is somewhere in an annual report or a strategic plan. When a rep has to collect all of it for two hundred people, either the campaign waits or the messages become general.

Outreach planner does that preparation and shows its work. The rep corrects it, decides who hears from the firm, and approves every word.

## What you can do with it

### Find out who buys in an industry

Type "I focus on healthcare providers" and see the roles that buy, the job titles each role covers, and the problems those people have. **Who am I missing?** suggests roles that are not on your list yet.

![Suggested roles for healthcare providers, each with the job titles it covers and a typical problem](docs/personas.png)

### Match your services to what a company needs

Add a company's plan, annual report or news. The planner looks for a need that one of your services meets and links it to the person who owns that problem. Every match quotes the company's own words and includes the strongest argument against it. When nothing fits, it can say so.

### Write messages you can check

Each draft lists what it claims about the company, with the quote behind each claim. You cannot approve a message that has a number no source supports.

<img src="docs/draft.png" width="620" alt="A draft email to a hospital leader, with three claims and the quote behind each one">

### Run the campaign in batches

Plan as many touches as you want by email, LinkedIn, phone or post, and choose the day for each. Add people in batches, so that ten start this week and ten start next week. You see every person, every touch and every date in one place, and on a calendar.

![A batch of four people with seven touches each. The colors show what is done, ready to send or waiting for review.](docs/batches.png)

### Learn what gets replies

The report compares replies by industry, service, role, message length and reason for writing. It says when a group is too small to draw a conclusion.

![Replies by month, and the lessons from a year of invented results](docs/report.png)

The [guide](docs/guide.md) covers the rest: practice areas and partners, importing a list, changing a campaign while it runs, and more.

## Try it

You need [Node](https://nodejs.org) 22.13 or later. The sample firm, its companies and a year of invented results load on the first start, so you can look around without an account or a key.

```sh
git clone https://github.com/Kevin-Boyle/OutreachPlanner.git
cd OutreachPlanner
npm install
npm start
```

Then open http://localhost:4100 and follow the [short tour](docs/guide.md#a-tour-of-the-sample).

To have [Claude](docs/setup.md#claude) do the research, the matching and the writing, add your own API key. To send approved email and see replies, connect a [mail account](docs/setup.md#email). Passwords and keys go to your computer's credential store.

## Where it stands

This is a working first version for one person. It has not been used for a real campaign yet.

- **Without a Claude key,** the planner matches by keywords and fills in templates. That is enough to try the app, but not to rely on: it chose the right service in 3 of 10 test cases.
- **With Claude,** the matching has not been measured yet. [The test](docs/development.md#how-well-does-matching-work) is in this repository.
- **The industry knowledge** that comes with the app was written from general knowledge, and no industry expert has reviewed it. Treat it as a first draft to correct.
- **Sending email** is tested against a test server, not yet with a real account.

A version that a whole team can share may come later.

## More

- [Guide](docs/guide.md): every part of the app, with pictures
- [How it decides](docs/how-it-decides.md): the rules for matches, ranking, drafts and the report
- [Connect Claude, email and public data](docs/setup.md)
- [Security](SECURITY.md): where passwords and data are, and what the app protects against
- [Development](docs/development.md): the code, the tests and what comes next

[MIT licence](LICENSE)
