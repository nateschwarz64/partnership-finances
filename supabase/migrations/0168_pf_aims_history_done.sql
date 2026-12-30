-- The all-time AIMS giving list was brought in once (Dec 29 2026); the one-time import comes out.
-- pf_gifts.history_key stays: it records which gifts were on that list.
drop function if exists public.pf_import_aims_history(jsonb);
