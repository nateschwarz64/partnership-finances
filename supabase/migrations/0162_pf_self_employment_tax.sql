-- Self-employment tax in the tax estimate (Nate, Dec 23). Ministers usually owe it on their salary AND the
-- housing allowance, unless they opted out with the IRS. It's a switch on Our finances, on to start; a tax pro
-- should confirm it. The Taxes fund then saves for it and shows the year's taxes as its goal.

alter table public.pf_settings add column tax_self_employment boolean not null default false;
grant select (tax_self_employment) on public.pf_settings to authenticated;
grant update (tax_self_employment) on public.pf_settings to authenticated;

create or replace function public.pf_tax_estimate(p_year int default null) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare
  y public.pf_tax_years; kids int; se_on boolean; pay bigint; housing bigint; taxable bigint;
  se bigint; fed_before bigint; credit bigint; fed bigint; co bigint;
begin
  select * into y from public.pf_tax_years
   where year <= coalesce(p_year, extract(year from public.today_mt())::int) order by year desc limit 1;
  if not found then select * into y from public.pf_tax_years order by year limit 1; end if;
  select tax_children, tax_self_employment into kids, se_on from public.pf_settings where id = 1;
  select coalesce(sum(monthly_gross_cents) filter (where kind <> 'housing_allowance'), 0) * 12,
         coalesce(sum(monthly_gross_cents) filter (where kind = 'housing_allowance'), 0) * 12
    into pay, housing from public.pf_income_sources where archived_at is null;
  -- 15.3% on 92.35% of all pay, housing allowance included (far below the Social Security wage cap).
  se := case when se_on then round((pay + housing) * 0.9235 * 0.153)::bigint else 0 end;
  -- Half of it comes off the income that's taxed.
  taxable := greatest(0, pay - y.std_deduction_cents - se / 2);
  fed_before := public.pf_bracket_tax(taxable, y.brackets);
  credit := least(fed_before, coalesce(kids, 0) * y.child_credit_cents);
  fed := fed_before - credit + se;
  co := public.pf_bracket_tax(taxable, y.state_brackets);
  return jsonb_build_object(
    'year', y.year, 'pay_cents', pay, 'housing_cents', housing, 'std_deduction_cents', y.std_deduction_cents,
    'self_employment', coalesce(se_on, false), 'self_employment_cents', se,
    'taxable_cents', taxable, 'federal_before_credit_cents', fed_before, 'children', coalesce(kids, 0),
    'child_credit_cents', credit, 'federal_cents', fed, 'state_cents', co, 'total_cents', fed + co,
    'monthly_cents', round((fed + co) / 12.0)::bigint,
    'federal_quarter_cents', round(fed / 4.0)::bigint, 'state_quarter_cents', round(co / 4.0)::bigint);
end $$;

-- Same as before, plus the fund's goal is the year's taxes.
create or replace function public.pf_sync_tax_budget() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  f public.pf_funds; e jsonb; total int; delta int; v_parts jsonb; v_amount int;
  this_month date := date_trunc('month', public.today_mt())::date;
begin
  select * into f from public.pf_funds where slug = 'taxes' and archived_at is null;
  if not found then return; end if;
  e := public.pf_tax_estimate();
  total := (e->>'monthly_cents')::int;
  delta := total - f.monthly_budget_cents;
  if delta <> 0 then
    insert into public.pf_budget_months (month, fund_id, budget_cents)
    select mm::date, f.id, f.monthly_budget_cents
      from generate_series(greatest((select budget_start from public.pf_settings where id = 1), date_trunc('month', f.created_at)::date),
                           this_month - interval '1 month', interval '1 month') mm
    on conflict (month, fund_id) do nothing;
    insert into public.pf_budget_months (month, fund_id, budget_cents)
    values (this_month, f.id, greatest(0, public.pf_budget_for(this_month, f.id) + delta))
    on conflict (month, fund_id) do update set budget_cents = excluded.budget_cents;
    update public.pf_funds set monthly_budget_cents = total, updated_at = now() where id = f.id;
  end if;
  update public.pf_funds set goal_cents = nullif((e->>'total_cents')::int, 0), updated_at = now()
   where id = f.id and goal_cents is distinct from nullif((e->>'total_cents')::int, 0);
  v_amount := (e->>'federal_quarter_cents')::int + (e->>'state_quarter_cents')::int;
  v_parts := jsonb_build_array(
    jsonb_build_object('label', 'Federal (IRS)', 'amount_cents', (e->>'federal_quarter_cents')::int),
    jsonb_build_object('label', 'Colorado', 'amount_cents', (e->>'state_quarter_cents')::int));
  update public.pf_bills b set amount_cents = v_amount, parts = v_parts
   where b.fund_id = f.id and b.archived_at is null
     and (b.amount_cents, b.parts) is distinct from (v_amount, v_parts);
end $$;
revoke execute on function public.pf_sync_tax_budget() from public, anon, authenticated;

drop trigger pf_settings_taxes on public.pf_settings;
create trigger pf_settings_taxes after update of tax_children, tax_self_employment on public.pf_settings
  for each statement execute function public.pf_taxes_follow_pay();

-- On to start (Nate asked for a savings goal for taxes). Saving starts in January: this December keeps $0.
update public.pf_settings set tax_self_employment = true where id = 1;
update public.pf_budget_months set budget_cents = 0
 where month = date '2026-12-01' and fund_id = (select id from public.pf_funds where slug = 'taxes');
