-- Two budgets: the working budget (what we live on now, the one every fund is paced against) and an
-- ideal budget (what we'd spend and save if support were fully raised). Each step raises one fund's
-- working amount toward its ideal from a month on, and is kept so we can see how far we've come.

-- ---------- the ideal amount for each fund ----------
-- null = no ideal set: the fund's ideal is what it has now.
alter table public.pf_funds add column if not exists ideal_cents int check (ideal_cents >= 0);
-- Which fund gets the next step when there's room (1 first). null = after the ranked ones, in fund order.
alter table public.pf_funds add column if not exists ideal_rank int check (ideal_rank > 0);

-- ---------- steps taken toward the ideal ----------
create table if not exists public.pf_budget_steps (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references public.pf_funds(id),
  from_month date not null check (from_month = date_trunc('month', from_month)::date),
  old_cents int not null,
  new_cents int not null,
  created_at timestamptz not null default now()
);
create index if not exists pf_budget_steps_fund on public.pf_budget_steps (fund_id, from_month);
alter table public.pf_budget_steps enable row level security;
create policy member_read on public.pf_budget_steps for select to authenticated using (public.is_member());

-- ---------- change a fund's working amount from a month on ----------
-- Months before p_from keep the amount they had. p_from and any later month that already has its own
-- number move by the same difference, so a top-up made ahead of time isn't lost.
create or replace function public.pf_set_working_budget(p_fund uuid, p_cents int, p_from date) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  f public.pf_funds; delta int;
  from_month date := date_trunc('month', coalesce(p_from, public.today_mt()))::date;
  this_month date := date_trunc('month', public.today_mt())::date;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  if p_cents is null or p_cents < 0 then raise exception 'Amount can''t be below zero'; end if;
  if from_month < this_month then raise exception 'Pick this month or a later one'; end if;
  select * into f from public.pf_funds where id = p_fund and archived_at is null and kind = 'spending';
  if not found then raise exception 'That fund is gone'; end if;
  if f.slug = 'subs' then raise exception 'Subscriptions follows its bills: change those instead'; end if;
  if f.slug = 'taxes' then raise exception 'Taxes follows the tax estimate on Our finances'; end if;
  delta := p_cents - f.monthly_budget_cents;
  if delta = 0 then raise exception 'That''s already its amount'; end if;
  -- Freeze every month before the change at what it had.
  insert into public.pf_budget_months (month, fund_id, budget_cents)
  select mm::date, f.id, f.monthly_budget_cents
    from generate_series(greatest((select budget_start from public.pf_settings where id = 1), date_trunc('month', f.created_at)::date),
                         from_month - interval '1 month', interval '1 month') mm
  on conflict (month, fund_id) do nothing;
  update public.pf_budget_months set budget_cents = greatest(0, budget_cents + delta)
   where fund_id = f.id and month >= from_month;
  insert into public.pf_budget_months (month, fund_id, budget_cents) values (from_month, f.id, p_cents)
  on conflict (month, fund_id) do nothing;
  update public.pf_funds set monthly_budget_cents = p_cents, updated_at = now() where id = f.id;
  insert into public.pf_budget_steps (fund_id, from_month, old_cents, new_cents) values (f.id, from_month, f.monthly_budget_cents, p_cents);
end $$;
revoke all on function public.pf_set_working_budget(uuid, int, date) from public, anon;
grant execute on function public.pf_set_working_budget(uuid, int, date) to authenticated;

-- Take back the latest step for a fund, if nothing has changed it since.
create or replace function public.pf_undo_budget_step(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.pf_budget_steps; f public.pf_funds; delta int;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  select * into s from public.pf_budget_steps where id = p_id;
  if not found then raise exception 'That step is gone'; end if;
  if exists (select 1 from public.pf_budget_steps where fund_id = s.fund_id and created_at > s.created_at) then
    raise exception 'Undo the later step first'; end if;
  if s.from_month < date_trunc('month', public.today_mt())::date then raise exception 'That month has started, so change the amount instead'; end if;
  select * into f from public.pf_funds where id = s.fund_id;
  delta := s.old_cents - s.new_cents;
  update public.pf_budget_months set budget_cents = greatest(0, budget_cents + delta) where fund_id = f.id and month >= s.from_month;
  update public.pf_funds set monthly_budget_cents = s.old_cents, updated_at = now() where id = f.id;
  delete from public.pf_budget_steps where id = s.id;
end $$;
revoke all on function public.pf_undo_budget_step(uuid) from public, anon;
grant execute on function public.pf_undo_budget_step(uuid) to authenticated;

-- ---------- taxes on any pay ----------
-- The tax math on its own, so the ideal budget can ask "what would taxes be on that pay?".
-- Yearly salary/other pay and housing allowance in cents.
create or replace function public.pf_tax_on(p_pay bigint, p_housing bigint, p_year int default null) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare
  y public.pf_tax_years; kids int; se_on boolean; taxable bigint;
  se bigint; fed_before bigint; credit bigint; fed bigint; co bigint;
begin
  select * into y from public.pf_tax_years
   where year <= coalesce(p_year, extract(year from public.today_mt())::int) order by year desc limit 1;
  if not found then select * into y from public.pf_tax_years order by year limit 1; end if;
  select tax_children, tax_self_employment into kids, se_on from public.pf_settings where id = 1;
  -- 15.3% on 92.35% of all pay, housing allowance included (far below the Social Security wage cap).
  se := case when se_on then round((p_pay + p_housing) * 0.9235 * 0.153)::bigint else 0 end;
  -- Half of it comes off the income that's taxed.
  taxable := greatest(0, p_pay - y.std_deduction_cents - se / 2);
  fed_before := public.pf_bracket_tax(taxable, y.brackets);
  credit := least(fed_before, coalesce(kids, 0) * y.child_credit_cents);
  fed := fed_before - credit + se;
  co := public.pf_bracket_tax(taxable, y.state_brackets);
  return jsonb_build_object(
    'year', y.year, 'pay_cents', p_pay, 'housing_cents', p_housing, 'std_deduction_cents', y.std_deduction_cents,
    'self_employment', coalesce(se_on, false), 'self_employment_cents', se,
    'taxable_cents', taxable, 'federal_before_credit_cents', fed_before, 'children', coalesce(kids, 0),
    'child_credit_cents', credit, 'federal_cents', fed, 'state_cents', co, 'total_cents', fed + co,
    'monthly_cents', round((fed + co) / 12.0)::bigint,
    'federal_quarter_cents', round(fed / 4.0)::bigint, 'state_quarter_cents', round(co / 4.0)::bigint);
end $$;
grant execute on function public.pf_tax_on(bigint, bigint, int) to authenticated;

-- Same answer as before, now from the shared math.
create or replace function public.pf_tax_estimate(p_year int default null) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare pay bigint; housing bigint;
begin
  select coalesce(sum(monthly_gross_cents) filter (where kind <> 'housing_allowance'), 0) * 12,
         coalesce(sum(monthly_gross_cents) filter (where kind = 'housing_allowance'), 0) * 12
    into pay, housing from public.pf_income_sources where archived_at is null;
  return public.pf_tax_on(pay, housing, p_year);
end $$;

-- Taxes a month if pay rose just enough to cover p_spending a month (everything but taxes), with the
-- housing allowance as it is now and the rest as pay. Pay = spending + taxes on that pay, found by repeating.
create or replace function public.pf_ideal_taxes(p_spending int) returns int
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare housing bigint; pay bigint; tax bigint := 0; i int;
begin
  select coalesce(sum(monthly_gross_cents) filter (where kind = 'housing_allowance'), 0) * 12
    into housing from public.pf_income_sources where archived_at is null;
  for i in 1..30 loop
    pay := greatest(0, p_spending::bigint * 12 + tax - housing);
    tax := (public.pf_tax_on(pay, least(housing, p_spending::bigint * 12 + tax))->>'total_cents')::bigint;
  end loop;
  return round(tax / 12.0)::int;
end $$;
grant execute on function public.pf_ideal_taxes(int) to authenticated;
