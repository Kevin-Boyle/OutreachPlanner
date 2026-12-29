# How it decides

The rules behind the matches, the ranking, the drafts and the report. [Back to the README](../README.md)

## Evidence

Sources are stored as numbered passages. For each statement, Claude must return a passage number and an exact quote. The code compares the quote with the passage and discards the item if the words are not there. This proves that the source contains the sentence. It does not prove that the conclusion is right, so each match also shows the case against it, and a person accepts or rejects it.

## Ranking

The score is arithmetic, and the same inputs always give the same result. The default weights are 35 for offering fit, 25 for a recent reason to write, 20 for influence, 10 for relationship and 10 for reachability. Some people are held back whatever their score: those who opted out, said no, are already in a sequence, or were contacted recently.

![The ranked list of people, with the five parts of one score](people.png)

## Drafts and approval

Each message lists its claims with their quotes. Approval is blocked if a quote is not in its source, or if the message has a written number that no quote supports. A number in words ("six hospitals") is not checked. Common cold-email phrases and near-copies give a warning.

You approve the exact text and the exact recipient. A change to either one removes the approval.

## News

The app searches the last 60 days of headlines for a company's name, and Form 8-K filings if you add its SEC number. You decide which headline is a reason to write, and for which match. A person who did not answer an earlier sequence comes back to the list only when there is a newer event.

## Learning

New drafts use your last four edits and the last four messages that got a positive reply, as examples of style. They also get the lessons from the report.

The industry in the menu limits every list to that industry and the ones inside it. Companies and people have a location, and the map shows how many are in each state. If a person's own location is not known, the app uses the company's location and says so.

## What works

The report compares four things inside each industry: the reason to write, the length of the first email, the offering, and the kind of role. It then compares the results between industries, and separates three kinds of lesson: what works in more than one industry, what works in only one, and what worked in one but has too few people in another to know. A mix of industries is never compared as one group, because that can hide a pattern or make a false one.

A group needs 20 people. The app reports a difference only if the 95% ranges of the two rates do not overlap. That is a strict test, so it can miss a real but small difference. It also cannot show the cause: if short emails went mostly to one kind of role, the role can be the reason. The first emails of the last 14 days are left out until there is a reply.

## Replies

A reply stops the remaining touches and pauses messages to colleagues at the same company. An opt-out stops all contact at once.
