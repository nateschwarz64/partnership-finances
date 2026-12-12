-- Saving goals (Christmas, a trip, a car): a fund that gets a set amount every month, keeps
-- what isn't spent, and "opens" in a chosen month to be spent down.
alter table public.pf_funds
  add column goal_cents int check (goal_cents is null or goal_cents > 0),
  add column opens_month int check (opens_month between 1 and 12);

-- Each goal's balance as of a month: everything put in since the fund was made, minus everything spent.
create or replace function public.pf_goal_balances(p_month date)
returns table (fund_id uuid, put_in_cents int, spent_cents int, spent_this_month_cents int)
language sql stable security invoker set search_path = public, pg_temp as $$
  select f.id,
    coalesce((select sum(public.pf_budget_for(mm::date, f.id))
                from generate_series(greatest((select budget_start from public.pf_settings where id = 1), date_trunc('month', f.created_at)::date),
                                     p_month, interval '1 month') mm), 0)::int,
    coalesce((select -sum(t.amount_cents) from public.pf_transactions t
               where t.fund_id = f.id and t.month <= p_month and t.status <> 'review'), 0)::int,
    coalesce((select -sum(t.amount_cents) from public.pf_transactions t
               where t.fund_id = f.id and t.month = p_month and t.status <> 'review'), 0)::int
  from public.pf_funds f
  where f.goal_cents is not null and f.archived_at is null and public.is_member()
$$;
grant execute on function public.pf_goal_balances(date) to authenticated;
