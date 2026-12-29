# Connect Claude, email and public data

All of this is optional. The sample works without it. [Back to the README](../README.md)

## Claude

Without a key, research uses keywords and drafts use templates. With Claude, the app reads the text and writes the drafts.

Sign in with the [`ant` command](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart), which needs no key, or save an API key:

```sh
ant auth login             # then copy .env.example to .env and set USE_CLAUDE=1
npm run connect claude     # or: asks for a key, checks it and saves it
```

The key goes to the credential store of your computer, not to a file. The default model is Claude Opus 5.6, which requires 30-day data retention. If a safety filter stops a request, the API can answer with another Claude model. The app records the cost of each request and stops at a monthly limit that you set.

The company text, your offerings, your personas with your notes, and the name and title of each person go to the Claude API. When you import a file, the job titles that no persona lists also go there, without the names. Email addresses do not.

## Email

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

## Public data

| Source | What it gives | Key |
| --- | --- | --- |
| [SEC EDGAR](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) | Business and results sections of the latest 10-K, and the head office | None. The SEC asks you to identify yourself: set `SEC_USER_AGENT` in `.env` to a name and an email address |
| [ProPublica Nonprofit Explorer](https://projects.propublica.org/nonprofits/api) | Up to five years of Form 990 figures, and the head office | None |
| [GDELT](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/) | Headlines from the last 60 days. The search sends the company name | None |
| Pasted text | Plans, news, annual reports | None |

To set `SEC_USER_AGENT`, copy `.env.example` to `.env` and fill in that line.
