-- Baby gifts nearly always come from partners: link the gift to the partner (typed name stays as a fallback).
-- These gifts still don't count toward partner support.
alter table public.pf_fund_gifts add column partner_id uuid references public.pf_partners(id) on delete set null;
create index pf_fund_gifts_partner on public.pf_fund_gifts (partner_id);
