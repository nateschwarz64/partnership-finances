-- One Subscriptions fund instead of memberships and software scattered across Fun, Shopping, Health and Misc.
-- Three lines: Streaming, Apps & software, Memberships. The monthly budget is the total of the
-- subscriptions saved as bills, with yearly ones counted as a monthly share, and the fund keeps
-- what it doesn't spend so a yearly renewal is already covered when it comes.

-- ---------- the fund ----------
update public.pf_funds set sort = sort + 1 where sort >= 8 and sort < 90;
insert into public.pf_funds (slug, name, kind, carry_over, color, icon, sort)
values ('subs', 'Subscriptions', 'spending', true, '#6C7BD9', '🔄', 8)
on conflict (slug) do nothing;
update public.pf_funds set spare_rank = null, spare_cap_cents = null where slug = 'subs';

-- The old lines that move, and the new line each becomes.
create temp table moving as
select c.id, c.fund_id as old_fund, v.new_name
  from public.pf_categories c join public.pf_funds f on f.id = c.fund_id
  join (values ('fun', 'streaming', 'Streaming'), ('misc', 'software', 'Apps & software'),
               ('shop', 'memberships', 'Memberships'), ('health', 'gyms', 'Memberships')) v(slug, old_name, new_name)
    on v.slug = f.slug and v.old_name = lower(c.name)
 where c.archived_at is null;

-- How much of each old fund's budget was going to these lines: the larger of the bills saved
-- for them and the last six months' average spending. Taken off those funds from this month on.
create temp table trimmed as
select m.old_fund as fund_id, sum(greatest(
         coalesce((select sum(case b.frequency when 'monthly' then b.amount_cents when 'quarterly' then b.amount_cents / 3.0
                                              when 'semiannual' then b.amount_cents / 6.0 else b.amount_cents / 12.0 end)
                     from public.pf_bills b where b.category_id = m.id and b.archived_at is null), 0),
         coalesce((select -sum(t.amount_cents) / 6.0 from public.pf_transactions t
                    where t.category_id = m.id and t.status <> 'review'
                      and t.month >= (date_trunc('month', public.today_mt()) - interval '6 months')::date
                      and t.month < date_trunc('month', public.today_mt())::date), 0)))::int as cents
  from moving m group by m.old_fund;

update public.pf_funds f set monthly_budget_cents = greatest(0, f.monthly_budget_cents - t.cents)
  from trimmed t where t.fund_id = f.id;
update public.pf_budget_months bm set budget_cents = greatest(0, bm.budget_cents - t.cents)
  from trimmed t where t.fund_id = bm.fund_id and bm.month >= date_trunc('month', public.today_mt())::date;

-- ---------- move the lines ----------
-- Streaming, Software and Memberships move as they are (renamed where needed), so purchases,
-- learned stores, bills and Wars that point at them follow. Gyms joins Memberships.
update public.pf_categories c set fund_id = (select id from public.pf_funds where slug = 'subs'), name = m.new_name, updated_at = now()
  from moving m where m.id = c.id and m.old_fund is distinct from (select id from public.pf_funds where slug = 'health');

do $$
declare gyms uuid; members uuid; subs uuid := (select id from public.pf_funds where slug = 'subs');
begin
  select m.id into gyms from moving m where m.old_fund = (select id from public.pf_funds where slug = 'health');
  select id into members from public.pf_categories where fund_id = subs and name = 'Memberships';
  if gyms is null then return; end if;
  if members is null then
    update public.pf_categories set fund_id = subs, name = 'Memberships', updated_at = now() where id = gyms;
    return;
  end if;
  update public.pf_transactions set category_id = members where category_id = gyms;
  update public.pf_transactions set guess_category_id = members where guess_category_id = gyms;
  update public.pf_rules set category_id = members where category_id = gyms;
  update public.pf_bills set category_id = members where category_id = gyms;
  update public.pf_wars set category_id = members where category_id = gyms;
  update public.pf_categories set archived_at = now() where id = gyms;
end $$;

update public.pf_transactions t set fund_id = c.fund_id from public.pf_categories c
 where c.id = t.category_id and c.fund_id = (select id from public.pf_funds where slug = 'subs') and t.fund_id is distinct from c.fund_id;
update public.pf_transactions t set guess_fund_id = c.fund_id from public.pf_categories c
 where c.id = t.guess_category_id and c.fund_id = (select id from public.pf_funds where slug = 'subs') and t.guess_fund_id is distinct from c.fund_id;
update public.pf_rules r set fund_id = c.fund_id from public.pf_categories c
 where c.id = r.category_id and c.fund_id = (select id from public.pf_funds where slug = 'subs') and r.fund_id <> c.fund_id;
update public.pf_bills b set fund_id = c.fund_id from public.pf_categories c
 where c.id = b.category_id and c.fund_id = (select id from public.pf_funds where slug = 'subs') and b.fund_id is distinct from c.fund_id;

drop table moving, trimmed;

insert into public.pf_categories (fund_id, name)
select (select id from public.pf_funds where slug = 'subs'), n from unnest(array['Streaming', 'Apps & software', 'Memberships']) n
on conflict (fund_id, name) do nothing;

-- ---------- the budget follows the subscriptions ----------
create or replace function public.pf_monthly_share(p_frequency text, p_cents int) returns int
language sql immutable as $$
  select round(p_cents / case p_frequency when 'quarterly' then 3.0 when 'semiannual' then 6.0 when 'yearly' then 12.0 else 1.0 end)::int
$$;

-- Set the Subscriptions budget to the total of its subscriptions, from this month on.
-- Earlier months keep the budget they had, so what was saved up doesn't change.
create or replace function public.pf_sync_subscriptions_budget() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare f public.pf_funds; total int; this_month date := date_trunc('month', public.today_mt())::date;
begin
  select * into f from public.pf_funds where slug = 'subs';
  if not found then return; end if;
  select coalesce(sum(public.pf_monthly_share(frequency, amount_cents)), 0) into total
    from public.pf_bills where fund_id = f.id and archived_at is null;
  insert into public.pf_budget_months (month, fund_id, budget_cents)
  select mm::date, f.id, f.monthly_budget_cents
    from generate_series(greatest((select budget_start from public.pf_settings where id = 1), date_trunc('month', f.created_at)::date),
                         this_month - interval '1 month', interval '1 month') mm
  on conflict (month, fund_id) do nothing;
  insert into public.pf_budget_months (month, fund_id, budget_cents) values (this_month, f.id, total)
  on conflict (month, fund_id) do update set budget_cents = excluded.budget_cents;
  update public.pf_funds set monthly_budget_cents = total, updated_at = now() where id = f.id and monthly_budget_cents <> total;
end $$;
revoke execute on function public.pf_sync_subscriptions_budget() from public, anon, authenticated;

create or replace function public.pf_bills_sync_subs() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin perform public.pf_sync_subscriptions_budget(); return null; end $$;
create trigger pf_bills_sync_subs after insert or update or delete on public.pf_bills
  for each statement execute function public.pf_bills_sync_subs();

select public.pf_sync_subscriptions_budget();

-- What the fund has as of a month: saved from earlier months, this month's amount, and what's been paid.
create or replace function public.pf_subscriptions_balance(p_month date)
returns table (fund_id uuid, carried_cents int, budget_cents int, spent_cents int)
language sql stable security invoker set search_path = public, pg_temp as $$
  with f as (
    select id, greatest((select budget_start from public.pf_settings where id = 1), date_trunc('month', created_at)::date) as start
      from public.pf_funds where slug = 'subs' and archived_at is null
  )
  select f.id,
    (coalesce((select sum(public.pf_budget_for(mm::date, f.id))
                 from generate_series(f.start, p_month - interval '1 month', interval '1 month') mm), 0)
     - coalesce((select -sum(t.amount_cents) from public.pf_transactions t
                  where t.fund_id = f.id and t.month >= f.start and t.month < p_month and t.status <> 'review'), 0))::int,
    public.pf_budget_for(p_month, f.id),
    coalesce((select -sum(t.amount_cents) from public.pf_transactions t
               where t.fund_id = f.id and t.month = p_month and t.status <> 'review'), 0)::int
  from f
  where public.is_member()
$$;
grant execute on function public.pf_subscriptions_balance(date) to authenticated;

-- ---------- suggestions from purchase history ----------
-- Stores you've said aren't a subscription (a one-time app purchase).
create table public.pf_sub_skips (
  payee_key text primary key check (payee_key <> ''),
  created_at timestamptz not null default now()
);
alter table public.pf_sub_skips enable row level security;
create policy member_all on public.pf_sub_skips for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, delete on public.pf_sub_skips to authenticated;

-- Stores sorted into Subscriptions in the last 13 months that aren't saved yet.
-- Charged in 3 of the last 6 months and recently: monthly. Charged once or twice: once a year, renewing a year after
-- the last charge. Anything else (a monthly one that stopped) is left out.
create or replace view public.pf_v_subscription_suggestions with (security_invoker = true) as
with lines as (
  select t.payee_key, t.description, t.tx_date, -t.amount_cents as cents, t.category_id
    from public.pf_transactions t join public.pf_funds f on f.id = t.fund_id
   where f.slug = 'subs' and t.status = 'sorted' and t.amount_cents < 0 and t.payee_key <> ''
     and t.tx_date >= (public.today_mt() - interval '13 months')::date
),
per_store as (
  select payee_key,
         count(*)::int as charges,
         count(distinct date_trunc('month', tx_date)) filter (where tx_date >= (date_trunc('month', public.today_mt()) - interval '6 months')::date)::int as recent_months,
         max(tx_date) as last_date,
         (array_agg(cents order by tx_date desc))[1] as last_cents,
         (array_agg(description order by tx_date desc))[1] as description,
         mode() within group (order by category_id) as category_id
    from lines group by payee_key
)
select p.payee_key, p.description, p.category_id, p.charges, p.last_date, p.last_cents as cents,
       case when p.recent_months >= 3 then 'monthly' else 'yearly' end as frequency,
       extract(day from p.last_date)::int as day_due,
       extract(month from p.last_date)::int as month_due
  from per_store p
 where ((p.recent_months >= 3 and p.last_date >= (public.today_mt() - interval '45 days')::date)   -- still charging monthly
        or (p.recent_months < 3 and p.charges <= 2))                                                -- once (or twice) a year
   and not exists (select 1 from public.pf_bills b where b.archived_at is null and b.payee_key = p.payee_key)
   and not exists (select 1 from public.pf_sub_skips s where s.payee_key = p.payee_key);
grant select on public.pf_v_subscription_suggestions to authenticated;

-- Subscriptions are suggested on their own page, so the Bills list leaves them out.
create or replace view public.pf_v_bill_suggestions with (security_invoker = true) as
with recent as (
  select t.payee_key, t.description, t.tx_date, -t.amount_cents as cents, t.fund_id, t.category_id
    from public.pf_transactions t join public.pf_funds f on f.id = t.fund_id
   where t.status = 'sorted' and t.amount_cents < 0 and f.kind = 'spending' and f.slug <> 'subs' and t.payee_key <> ''
     and t.tx_date >= (date_trunc('month', public.today_mt()) - interval '6 months')::date
     and t.tx_date < date_trunc('month', public.today_mt())::date
),
per_store as (
  select payee_key,
         count(distinct date_trunc('month', tx_date)) as months,
         count(*) as lines,
         percentile_disc(0.5) within group (order by cents) as typical_cents,
         percentile_disc(0.5) within group (order by extract(day from tx_date)::int) as typical_day,
         (array_agg(description order by tx_date desc))[1] as description,
         mode() within group (order by fund_id) as fund_id,
         mode() within group (order by category_id) as category_id
    from recent group by payee_key
)
select p.* from per_store p
 where p.months >= 3 and p.lines <= p.months + 1
   and (select count(*) from recent r where r.payee_key = p.payee_key
         and abs(r.cents - p.typical_cents) <= greatest(p.typical_cents * 0.2, 200)) >= 3
   and not exists (select 1 from public.pf_bills b where b.archived_at is null and b.payee_key = p.payee_key);
