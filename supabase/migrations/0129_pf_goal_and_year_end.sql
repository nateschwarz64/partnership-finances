-- The support goal can follow the budget: what the funds need each month, plus extra for taxes and fees.
alter table public.pf_settings add column support_extra_pct numeric not null default 0 check (support_extra_pct >= 0 and support_extra_pct < 100);

-- End-of-year thank-you project: who has had their card or letter this year.
create table public.pf_year_thanks (
  partner_id uuid not null references public.pf_partners(id) on delete cascade,
  year int not null,
  done_at timestamptz,
  note text,
  primary key (partner_id, year)
);
alter table public.pf_year_thanks enable row level security;
create policy member_all on public.pf_year_thanks for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.pf_year_thanks to authenticated;
