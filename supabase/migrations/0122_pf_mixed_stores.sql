-- Stores that are different every time (Amazon): no single guess, never sorted for you.
-- Instead the app shows where that store's purchases usually go, as quick picks.
create table public.pf_mixed_stores (
  payee_key text primary key check (payee_key <> ''),
  created_at timestamptz not null default now()
);
alter table public.pf_mixed_stores enable row level security;
create policy member_all on public.pf_mixed_stores for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, delete on public.pf_mixed_stores to authenticated;

insert into public.pf_mixed_stores (payee_key)
select distinct payee_key from public.pf_transactions
 where payee_key ~ '^(amazon|amzn) ?(mktpl|mktplace|marketplace|com|reta|retail)'
on conflict do nothing;

create or replace function public.pf_guess(p_payee_key text, p_amount int, out fund_id uuid, out category_id uuid)
language sql stable set search_path = public, pg_temp as $$
  select g.fund_id, g.category_id from (
    select r.fund_id, r.category_id, 1 as pri from public.pf_rules r
      join public.pf_funds f on f.id = r.fund_id
     where r.payee_key = p_payee_key and r.money_in = (p_amount > 0)
       and (p_amount < 0 or f.kind <> 'spending')
       and not exists (select 1 from public.pf_mixed_stores m where m.payee_key = p_payee_key)
    union all
    select b.fund_id, b.category_id, 2 from public.pf_bills b
     where p_amount < 0 and b.archived_at is null and b.fund_id is not null and b.payee_key = p_payee_key
       and abs(abs(p_amount) - b.amount_cents) <= greatest(b.amount_cents * 0.15, 100)
  ) g order by g.pri limit 1
$$;

create or replace function public.pf_confident(p_payee_key text, p_amount int, out fund_id uuid, out category_id uuid)
language sql stable set search_path = public, pg_temp as $$
  with hist as (
    select t.fund_id, t.category_id, abs(t.amount_cents) amt
      from public.pf_transactions t join public.pf_funds f on f.id = t.fund_id
     where t.payee_key = p_payee_key and p_payee_key <> ''
       and not exists (select 1 from public.pf_mixed_stores m where m.payee_key = p_payee_key) and t.status = 'sorted' and t.split_of is null
       and sign(t.amount_cents) = sign(p_amount) and t.tx_date >= public.today_mt() - 365
       and f.kind in ('spending', 'income', 'transfer') and f.goal_cents is null
  ), top as (
    select h.fund_id, h.category_id, count(*) n, (select count(*) from hist) total,
           percentile_disc(0.5) within group (order by h.amt) med
      from hist h group by 1, 2 order by n desc limit 1
  )
  select top.fund_id, top.category_id from top join public.pf_funds f on f.id = top.fund_id
   where top.n >= 4 and top.n >= 0.9 * top.total
     and (f.kind <> 'spending' or top.category_id is not null)
     and abs(p_amount) <= top.med * 3 + 2000
$$;

-- Where each mixed store's purchases have gone in the last year (sorted lines and split parts).
create or replace view public.pf_v_store_mix with (security_invoker = true) as
select t.payee_key, t.fund_id, t.category_id, count(*)::int n
  from public.pf_transactions t
  join public.pf_mixed_stores m on m.payee_key = t.payee_key
  join public.pf_funds f on f.id = t.fund_id and f.kind = 'spending' and f.archived_at is null
 where t.status = 'sorted' and t.amount_cents < 0 and t.category_id is not null
   and t.tx_date >= public.today_mt() - 365
 group by 1, 2, 3;
grant select on public.pf_v_store_mix to authenticated;

-- Lines already waiting from those stores lose their single guess.
update public.pf_transactions t set guess_fund_id = null, guess_category_id = null
  from public.pf_mixed_stores m where m.payee_key = t.payee_key and t.status in ('to_sort', 'review');
