-- A bill or subscription can be turned off for a while (Netflix on and off) and back on.
-- While it's off it isn't on the Bills calendar and doesn't count toward the Subscriptions budget.
alter table public.pf_bills add column paused_at timestamptz;

create or replace function public.pf_sync_subscriptions_budget() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare f public.pf_funds; total int; this_month date := date_trunc('month', public.today_mt())::date;
begin
  select * into f from public.pf_funds where slug = 'subs';
  if not found then return; end if;
  select coalesce(sum(public.pf_monthly_share(frequency, amount_cents)), 0) into total
    from public.pf_bills where fund_id = f.id and archived_at is null and paused_at is null;
  insert into public.pf_budget_months (month, fund_id, budget_cents)
  select mm::date, f.id, f.monthly_budget_cents
    from generate_series(greatest((select budget_start from public.pf_settings where id = 1), date_trunc('month', f.created_at)::date),
                         this_month - interval '1 month', interval '1 month') mm
  on conflict (month, fund_id) do nothing;
  insert into public.pf_budget_months (month, fund_id, budget_cents) values (this_month, f.id, total)
  on conflict (month, fund_id) do update set budget_cents = excluded.budget_cents;
  update public.pf_funds set monthly_budget_cents = total, updated_at = now() where id = f.id and monthly_budget_cents <> total;
end $$;
