-- Personal money: one fund each for Nate and Janessa, separate from Fun.
-- Each gets the same amount every month and keeps whatever isn't spent. A leftover never
-- moves to the other person or another fund, and going over just means next month starts behind.
alter table public.pf_funds add column personal boolean not null default false;

insert into public.pf_funds (slug, name, kind, carry_over, personal, color, icon, sort) values
  ('personal-nate', 'Nate''s personal', 'spending', true, true, '#5B8DEF', '🙋‍♂️', 13),
  ('personal-janessa', 'Janessa''s personal', 'spending', true, true, '#E25C8A', '🙋‍♀️', 14)
on conflict (slug) do nothing;

-- Sorting needs a category for spending funds; one plain one each.
insert into public.pf_categories (fund_id, name)
select id, 'Personal spending' from public.pf_funds where personal
on conflict (fund_id, name) do nothing;

-- Never part of the spare-money list.
update public.pf_funds set spare_rank = null, spare_cap_cents = null where personal;

-- Each person's money as of a month: what carried in from earlier months, this month's amount, and what's been spent.
create or replace function public.pf_personal_balances(p_month date)
returns table (fund_id uuid, carried_cents int, budget_cents int, spent_cents int)
language sql stable security invoker set search_path = public, pg_temp as $$
  with f as (
    select id, greatest((select budget_start from public.pf_settings where id = 1), date_trunc('month', created_at)::date) as start
      from public.pf_funds where personal and archived_at is null
  )
  select f.id,
    (coalesce((select sum(public.pf_budget_for(mm::date, f.id))
                 from generate_series(f.start, p_month - interval '1 month', interval '1 month') mm), 0)
     - coalesce((select -sum(t.amount_cents) from public.pf_transactions t
                  where t.fund_id = f.id and t.month >= f.start and t.month < p_month and t.status <> 'review'), 0))::int,
    case when p_month >= f.start then public.pf_budget_for(p_month, f.id) else 0 end,
    coalesce((select -sum(t.amount_cents) from public.pf_transactions t
               where t.fund_id = f.id and t.month = p_month and t.status <> 'review'), 0)::int
  from f
  where public.is_member()
$$;
grant execute on function public.pf_personal_balances(date) to authenticated;

-- Change a person's monthly amount from this month on. Earlier months keep the amount they had,
-- so what already carried over doesn't change.
create or replace function public.pf_set_personal_amount(p_fund uuid, p_cents int) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare f public.pf_funds; this_month date := date_trunc('month', public.today_mt())::date;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  if p_cents is null or p_cents < 0 then raise exception 'Amount can''t be below zero'; end if;
  select * into f from public.pf_funds where id = p_fund and personal;
  if not found then raise exception 'Not a personal fund'; end if;
  insert into public.pf_budget_months (month, fund_id, budget_cents)
  select mm::date, f.id, f.monthly_budget_cents
    from generate_series(greatest((select budget_start from public.pf_settings where id = 1), date_trunc('month', f.created_at)::date),
                         this_month - interval '1 month', interval '1 month') mm
  on conflict (month, fund_id) do nothing;
  insert into public.pf_budget_months (month, fund_id, budget_cents) values (this_month, f.id, p_cents)
  on conflict (month, fund_id) do update set budget_cents = excluded.budget_cents;
  update public.pf_funds set monthly_budget_cents = p_cents, updated_at = now() where id = f.id;
end $$;
revoke execute on function public.pf_set_personal_amount(uuid, int) from public, anon;
grant execute on function public.pf_set_personal_amount(uuid, int) to authenticated;
