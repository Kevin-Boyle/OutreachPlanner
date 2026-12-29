# Security

The app is made for one person on their own computer.

- **Passwords and keys** are in the Mac Keychain, the Windows Credential Manager or the Linux system keyring. They are never in a file, in the database or in the browser. `npm run connect` shows what is connected, and `npm run connect remove mail` removes it. Other programs that run under your user account can possibly read the credential store too. This is tested on Linux, and not yet on Mac or Windows.
- **An older version kept them in `.env`.** The app no longer reads them from there. `npm run connect move` puts them in the credential store and deletes the lines from the file.
- **On a computer without a credential store,** a password manager or a server can supply `ANTHROPIC_API_KEY`, `MAIL_USER` and `MAIL_PASSWORD` as environment variables for one run.
- **Access.** The app has no sign-in. It accepts connections only from the same computer, and refuses requests from other websites. Other people who use the same computer at the same time can open it. Do not put it on a server or open its port to a network.
- **Your data** is in `data/planner.db`, which only your user account can read. The file is not encrypted, so turn on disk encryption, such as FileVault or BitLocker.
- **Text from other people,** such as reports, headlines and imported files, is marked as untrusted when it goes to Claude. This lowers the risk that hidden instructions change a draft, but does not remove it. Read each message before you approve it. A link in a draft gives a warning.

To report a security problem, open an issue that asks for a private contact. Do not describe the problem in the issue.
