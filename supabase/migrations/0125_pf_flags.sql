-- Flag a purchase to come back to (ask each other about it, watch for a refund, dispute it).
alter table public.pf_transactions add column flagged_at timestamptz, add column flag_note text;
create index pf_tx_flagged on public.pf_transactions (flagged_at) where flagged_at is not null;
