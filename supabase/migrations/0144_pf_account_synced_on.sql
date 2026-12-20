-- The day an account's bank activity was last brought in (or marked up to date), so a quiet account
-- with no new purchases doesn't look behind.
alter table public.pf_accounts add column synced_on date;
