# Bank alert email importer

A small Apps Script on Nate's Google account. Every hour it reads new bank alert emails and adds the purchases to the app's **To sort** list. It only reads emails with the **Bank alerts** label.

## One-time setup (about 10 minutes)

1. **Turn on alerts at each bank**, sent to your Gmail:
   - Chase app → Profile → Account alerts → your card → *Transaction* alerts → "more than $0.01" (or the lowest it allows), by email.
   - Schwab and BluPeak: in their alert settings, turn on email alerts for debits/withdrawals and deposits if they offer them.
2. **Gmail filter:** search `from:(chase.com OR schwab.com OR blupeak.com) (transaction OR purchase OR withdrawal OR deposit)` → Create filter → *Apply the label* **Bank alerts** (new label) → also tick *Also apply to matching conversations* if you want past ones.
3. **Make the script:** script.google.com → New project → name it "P&F importer". Paste `Code.gs`. In Project Settings tick *Show appsscript.json* and paste `appsscript.json`.
4. **Secret:** in the app, More → Email importer → Make a secret. Copy it.
5. **Script property** (Project Settings → Script properties → Add): `INGEST_TOKEN` = the secret from step 4. (The app's address and public key are already in the code.)
   In the app, add the last 4 digits for each account (More → Bank accounts) so alerts land on the right account.
6. Pick `dryRun` and press **Run**. Allow access. The log shows what it read from your alerts; nothing is sent.
7. Pick `setup` and press **Run**. It now runs every hour.

Emails it can't read get the label *Bank alerts/Not a purchase*, so nothing is lost and the parser can be improved from real examples.
