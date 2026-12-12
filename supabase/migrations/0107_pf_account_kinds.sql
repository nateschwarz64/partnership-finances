-- Accounts can be investments too (Vanguard).
alter table public.pf_accounts drop constraint pf_accounts_kind_check;
alter table public.pf_accounts add constraint pf_accounts_kind_check check (kind in ('checking','savings','card','investment','loan','other'));
