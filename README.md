# Partnership & Finances

Nate and Janessa's partner support and family budget app. It replaces the "Home Base" Apps Script app (and before that, two AppSheet apps).

- **App:** Next.js 15 as a static site on GitHub Pages (free), deployed from this repo on every merge to `main`.
- **Data and logins:** Supabase, shared with Home HQ (one household login for both apps). Free tier.
- **Imports:** an Apps Script job on Nate's Google account reads bank alert emails hourly and sends new purchases to Supabase (`importer/`). Monthly statement CSVs are a check for anything alerts missed.

Proposal: https://claude.ai/artifact/ESA9PJ7qspp6rCvY3TkmHe

## Phases

1. Budget core: funds, categories, purchases, fund rings, To sort, email importer, monthly statement check.
2. Partners: partners, gifts, support goal, tasks, message templates, weekly check-in.
3. Month end and planning: guided close, plan next month, bills, savings goals, accounts.

## Deploy (GitHub Pages)

The site is a static build served at https://nateschwarz64.github.io/partnership-finances/. Every merge to `main` runs `.github/workflows/deploy.yml`. The repo is public: it holds no secrets (the Supabase publishable key is meant to be public), and the data is protected by the household login and row-level security in Supabase.

Supabase → Authentication → URL Configuration lists `https://nateschwarz64.github.io/partnership-finances/login/` under Redirect URLs so confirmation and reset emails come back here.

## Database

Migrations live in `supabase/migrations/` (numbered from 0101 so they never clash with Home HQ's) and are applied to the shared Supabase project. All tables and functions start with `pf_`.

## Checks

`npm test` runs the money rules against a throwaway Postgres built from `supabase/migrations/`, with made-up data. It never connects to Supabase. CI runs it on every pull request.

## Copies

More › Save a copy downloads everything in the app as one file (receipt photos aren't in it). Keep it somewhere private; never commit one. To put rows back, turn the file into SQL with `node scripts/restore-copy.mjs <copy.json> <out folder>` and run the files in order in the Supabase SQL editor. It only adds what's missing. For a new, empty project, run every migration first and add `--new-project`.

The midnight copy does the same by itself: `public/midnight-copy/` is an Apps Script that runs on Nate's own Google account and saves to his Drive when something changed. The app fills in a key made on that page. The key can only read, only its hash is stored (`pf_copy_status`), and it can be turned off in the app. If it misses three nights, Home says so.

## The weekly rhythm

`pf_plan_week()` deals the week's partners whenever Home or Partners opens (a second time in the same week it has nothing to add). How many is set on Partners > How often we reach out. The person who's gone longest without hearing from us comes first, one line per household, shared between the two of us, and anyone not reached carries over and counts toward the number. A monthly partner whose gift for a finished month didn't come goes to the top as a check-in, but only once both AIMS statements for that month are in, and (for people who give through Springs Church) that month's PDF is too. "Yes, sent it" is `pf_log_touch()`, which saves who, when and how, and can be undone.

## Springs Church gifts

Some partners give through Springs Church, which sends a monthly PDF of who gave and passes the money on to AIMS in one payment. Partners > Springs Church gifts reads that PDF on the device (`lib/pdf.ts` gets the text and where it sits, `lib/springs.ts` turns that back into rows) and `pf_import_church()` saves a gift for each person. Bringing a month in again makes it match the newer PDF. The church's own line on the AIMS statement is tied to the month it pays for (`pf_gifts.pays_report_id`) and left out of every total, list and thank-you, so **anything new that adds up `pf_gifts` has to leave out rows with `pays_report_id`**. The PDFs in `tests/files/` are made up; never commit a real one.
