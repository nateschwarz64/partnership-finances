# Working in this repo

- Changes go through pull requests; never push straight to `main` after the first commit. CI (typecheck + build) must pass.
- Database changes: add a new numbered file in `supabase/migrations/`; never edit one that has been applied. Business rules live in Postgres functions; the app calls them.
- The Supabase project is shared with Home HQ (`nateschwarz64/home-hq`). Never change or drop Home HQ's tables, functions or policies from here. Reuse its household login (`household_emails`, `is_member()`).
- Bank amounts are stored exactly as the bank gives them (signed). Display amounts as positive with Spent / Money in.
- No one-off helpers left in the app: one-time migrations and fixes run once and are removed in the next change.
- Plain, friendly wording in the UI. Nate and Janessa use it mostly on phones.
