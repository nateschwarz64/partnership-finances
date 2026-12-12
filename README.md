# Partnership & Finances

Nate and Janessa's partner support and family budget app. It replaces the "Home Base" Apps Script app (and before that, two AppSheet apps).

- **App:** Next.js 15 on Netlify (free), deployed from this repo. Every pull request gets its own preview link; merging to `main` deploys.
- **Data and logins:** Supabase, shared with Home HQ (one household login for both apps). Free tier.
- **Imports:** an Apps Script job on Nate's Google account reads bank alert emails hourly and sends new purchases to Supabase (`importer/`). Monthly statement CSVs are a check for anything alerts missed.

Proposal: https://claude.ai/artifact/ESA9PJ7qspp6rCvY3TkmHe

## Phases

1. Budget core: funds, categories, purchases, fund rings, To sort, email importer, monthly statement check.
2. Partners: partners, gifts, support goal, tasks, message templates, weekly check-in.
3. Month end and planning: guided close, plan next month, bills, savings goals, accounts.
