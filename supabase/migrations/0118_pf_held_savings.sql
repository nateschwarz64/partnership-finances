-- Money held for someone else (gifts for the baby's savings) that lands in our checking.
-- Sorting a deposit to a 'held' fund sets it aside: it isn't household income, isn't spending,
-- and isn't partner support. Moving it out later (to her own account) is sorted to the same fund.
alter table public.pf_funds drop constraint pf_funds_kind_check;
alter table public.pf_funds add constraint pf_funds_kind_check check (kind in ('spending','income','transfer','held'));

insert into public.pf_funds (slug, name, kind, icon, sort, carry_over)
values ('baby-savings', 'Baby''s savings', 'held', '🐣', 90, true)
on conflict (slug) do nothing;

-- Who gave what, for thank-yous. tx_id links the bank deposit when there is one (cash can be logged too).
create table public.pf_fund_gifts (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references public.pf_funds(id),
  tx_id uuid references public.pf_transactions(id) on delete set null,
  giver text not null,
  amount_cents int not null check (amount_cents > 0),
  gift_date date not null default public.today_mt(),
  note text,
  thanked_at date,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index pf_fund_gifts_fund on public.pf_fund_gifts (fund_id, gift_date desc);
alter table public.pf_fund_gifts enable row level security;
create policy member_all on public.pf_fund_gifts for all to authenticated using (public.is_member()) with check (public.is_member());

-- What's being held: deposits sorted in, minus what's been moved out or spent on her.
create or replace view public.pf_v_held_balances with (security_invoker = true) as
select f.id as fund_id,
       coalesce(sum(t.amount_cents) filter (where t.amount_cents > 0), 0)::int as in_cents,
       coalesce(-sum(t.amount_cents) filter (where t.amount_cents < 0), 0)::int as out_cents,
       coalesce(sum(t.amount_cents), 0)::int as balance_cents
  from public.pf_funds f
  left join public.pf_transactions t on t.fund_id = f.id and t.status = 'sorted'
 where f.kind = 'held' and f.archived_at is null
 group by f.id;
grant select on public.pf_v_held_balances to authenticated;
