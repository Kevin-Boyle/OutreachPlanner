# Guide

What each part of Outreach planner does, in the order that you would use it. The pictures show the invented sample firm that loads on the first start. [Back to the README](../README.md)

## A tour of the sample

1. Open **Personas**, write "I focus on healthcare providers", and select **Suggest personas** to see who is missing.
2. Open **Companies** and then **Juniper Ridge Children's**. Its sources are saved, but nobody has researched it. Select **Research this company**.
3. Read the proposed matches, and select a quote to see it in the source. Accept the match for the patient access leader. Look carefully at the one for the nursing leader: the keyword search proposes it because the report mentions nurse turnover, but the report says turnover is at its lowest ever. Reject it.
4. Open **People**. Odalys Fennimore is now ready. Open **Details** to see how the score is made, and add them to a campaign.
5. Review the drafts. Add a sentence with a number that is not in any source, and see that approval is blocked.
6. Open **Campaigns** and start a new one for Patient access redesign. Add a touch, select **Add people**, choose ten and put four in each batch.
7. Add another touch after that, and see who gets it. Then open **Calendar**.
8. Open **Report** to see what worked in a year of invented results.

## Find out who buys

A persona is a broad role, such as IT leader, with the job titles it covers: chief information officer, vice president of IT, director of IT. Each industry has its own list. **Who am I missing?** suggests roles that you have not covered, and each persona says where it came from and whether you have checked it.

![Personas for healthcare providers, with suggestions for the ones that are missing](personas.png)

Ten industries have a first set of personas. For any other one, Claude writes the set, or you begin with roles that most companies have. If you have no key but use Claude or another chat, the planner writes the question for you to copy and reads the answer that you paste back.

The comparison puts the same kind of role side by side across industries, which helps when a rep moves from one industry to another.

![Four personas of one kind, compared across industries](compare-personas.png)

## Organize what the firm sells

Offerings sit in practice areas, and a practice area can contain smaller ones, such as Cloud inside Technology. Each offering shows the practice it comes from and any partner you sell it with. An offering can be for every industry, a group of industries or only one. A coverage table shows which industries and roles have nothing yet.

![Offerings in their practice areas, with the partner for each one](offerings.png)

A new offering starts from one sentence.

![An offering drafted from one sentence, with the persona that has the problem](new-offering.png)

## Turn a list of people into a plan

Import people from a CSV file, and check the persona and the suggested offering for each one before anything is saved. If you have research on the company, the offering comes from that research. When you correct a job title, the planner remembers it for the next file.

![People from a file, each with a persona and an offering](import.png)

## Plan a campaign

A touch is one planned contact: an email, a LinkedIn invitation or message, a phone call, or anything else, such as a letter. Start from a ready plan or from nothing, then add touches and set the day for each one. The planner can write a text for each person, or you can write one text for everybody with the person's name and company filled in.

![The touches of a campaign, each with its day, channel and purpose](touches.png)

Then add people and say how many start together. Forty people in batches of ten, one week apart, is one step. You see the dates before you add anybody.

![Ten people divided into three batches, with the start and the last touch of each one](add-people.png)

Each batch shows every person and every touch: what is done, what is ready, what needs a review and what has no text yet. You can move a batch before it starts, move one person to another batch, and pause or stop a batch.

![Batches with one row for each person and one column for each touch](batches.png)

The calendar shows when batches start and what is planned for each day. You can export it as a file for Google Calendar, Outlook or Apple Calendar.

![The calendar, with the start of each batch and the planned touches](calendar.png)

You can change a plan while people are in the middle of it:

- **A new touch** goes to everybody who has not passed its day. People who finished without a reply continue. People who are past that day do not get it.
- **A new day for a touch** moves only what is not sent. A date that you set by hand for one person stays, and nothing moves into the past.
- **A removed touch** disappears for everybody who did not receive it. What was sent stays in the history.
- **A new text** replaces only drafts that nobody edited or approved.

## Write messages that show their source

Each draft lists its claims about the company with the quotes behind them. A message cannot be approved if a quote is not in its source, or if it has a written number that no quote supports.

![A draft email with three claims and the quote behind each one](draft.png)

## Develop a persona or an offering in a conversation

You can develop a persona, an offering or an industry in a conversation. Claude suggests changes, and you accept, edit or leave out each one. Each suggestion says if it comes from you, from your saved research, or from general knowledge that you must check. The code compares the words with what you said or saved, so Claude cannot present a guess as your own statement. It never suggests proof, because only you know which results are true. Without a key, the planner asks fixed questions and puts your answers in the right fields.

## See what works

The report compares replies by reason to write, length of email, offering and role. It separates what works across industries from what works in only one, and says when there are too few people to know.

![The report, with replies by month and the lessons from two industries](report.png)

## Change it for your firm

- **Offerings, partners, industries and personas:** their pages in the app. A record that you change there is yours, and an update does not replace it.
- **Your name, limits and weights:** the Setup page.
- **Another industry with events and topics:** copy a file in `packs/`, change it, and start the app again. Events and topics tell the research step what to look for.
- **An update:** stop the app, run `git pull`, `npm install` and `npm start`. Your data stays.
- **An empty start:** run `npm run reset -- --yes`, then start with `SAMPLE=0 npm start`.

## What it does not do

- It does not send anything on its own.
- It does not automate LinkedIn or phone calls. The planner tells you when they are due, and you do them.
- It does not know public holidays. It plans on every weekday, so move a touch that falls on one.
- The calendar export is a copy. If the plan changes, export it again.
- It does not find contacts. You add them by hand or from a CSV file.
- It has no sign-in and is made for one person on one computer. See [Security](../SECURITY.md).
- It is not legal advice. The app adds a postal address and an opt-out line to each email, but you are responsible for the rules that apply to you.
