-- Taxes we pay ourselves (Nate, Dec 20). AIMS doesn't take income tax out of the paycheck, so the app works out
-- what to set aside each month from the pay lines typed on Overview. Income tax counts salary and other pay,
-- never the clergy housing allowance. Federal (married filing jointly, standard deduction, child tax credit)
-- plus Colorado, both on the same taxable income. No self-employment tax: Nate is paid as an employee.

-- ---------- tax rates by year (add a row each year when the IRS publishes them) ----------
create table public.pf_tax_years (
  year int primary key,
  std_deduction_cents bigint not null,
  brackets jsonb not null,          -- federal, married filing jointly: [[from_cents, percent], ...]
  child_credit_cents bigint not null,
  state_brackets jsonb not null,    -- Colorado, on federal taxable income: [[from_cents, percent], ...]
  created_at timestamptz not null default now()
);
alter table public.pf_tax_years enable row level security;
create policy member_read on public.pf_tax_years for select to authenticated using (public.is_member());
grant select on public.pf_tax_years to authenticated;

-- 2026: IRS inflation adjustments for 2026 (with the One Big Beautiful Bill); Colorado flat 4.4%.
-- 2027: IRS inflation adjustments for 2027; Colorado's graduated rates start in 2027.
insert into public.pf_tax_years (year, std_deduction_cents, brackets, child_credit_cents, state_brackets) values
  (2026, 3220000, '[[0,10],[2480000,12],[10080000,22],[21140000,24],[40355000,32],[51245000,35],[76870000,37]]', 220000,
         '[[0,4.4]]'),
  (2027, 3320000, '[[0,10],[2560000,12],[10405000,22],[21825000,24],[41665000,32],[52910000,35],[79365000,37]]', 230000,
         '[[0,3.7],[2500000,4.2],[10000000,4.4],[50000000,7.4],[75000000,7.9],[100000000,8.4]]')
on conflict (year) do nothing;

-- Children under 17 for the child tax credit (typed on Overview).
alter table public.pf_settings add column tax_children int not null default 2 check (tax_children between 0 and 20);
grant select (tax_children) on public.pf_settings to authenticated;
grant update (tax_children) on public.pf_settings to authenticated;

-- Tax on an amount through a set of brackets.
create or replace function public.pf_bracket_tax(p_income bigint, p_brackets jsonb) returns bigint
language sql immutable as $$
  select coalesce(round(sum(greatest(0, least(p_income, coalesce(nxt, p_income)) - frm) * pct / 100)), 0)::bigint
    from (select (b->>0)::bigint as frm, (b->>1)::numeric as pct, lead((b->>0)::bigint) over (order by ord) as nxt
            from jsonb_array_elements(p_brackets) with ordinality e(b, ord)) x
$$;

-- The year's estimate, with each step so Overview can show how it was figured.
create or replace function public.pf_tax_estimate(p_year int default null) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare
  y public.pf_tax_years; kids int; pay bigint; housing bigint; taxable bigint;
  fed_before bigint; credit bigint; fed bigint; co bigint;
begin
  select * into y from public.pf_tax_years
   where year <= coalesce(p_year, extract(year from public.today_mt())::int) order by year desc limit 1;
  if not found then select * into y from public.pf_tax_years order by year limit 1; end if;
  select tax_children into kids from public.pf_settings where id = 1;
  select coalesce(sum(monthly_gross_cents) filter (where kind <> 'housing_allowance'), 0) * 12,
         coalesce(sum(monthly_gross_cents) filter (where kind = 'housing_allowance'), 0) * 12
    into pay, housing from public.pf_income_sources where archived_at is null;
  taxable := greatest(0, pay - y.std_deduction_cents);
  fed_before := public.pf_bracket_tax(taxable, y.brackets);
  credit := least(fed_before, coalesce(kids, 0) * y.child_credit_cents);
  fed := fed_before - credit;
  co := public.pf_bracket_tax(taxable, y.state_brackets);
  return jsonb_build_object(
    'year', y.year, 'pay_cents', pay, 'housing_cents', housing, 'std_deduction_cents', y.std_deduction_cents,
    'taxable_cents', taxable, 'federal_before_credit_cents', fed_before, 'children', coalesce(kids, 0),
    'child_credit_cents', credit, 'federal_cents', fed, 'state_cents', co, 'total_cents', fed + co,
    'monthly_cents', round((fed + co) / 12.0)::bigint,
    'federal_quarter_cents', round(fed / 4.0)::bigint, 'state_quarter_cents', round(co / 4.0)::bigint);
end $$;
grant execute on function public.pf_tax_estimate(int) to authenticated;

-- ---------- the Taxes saving fund and its four payments ----------
insert into public.pf_funds (slug, name, kind, icon, sort, saving, carry_over, kept_in, monthly_budget_cents)
select 'taxes', 'Taxes', 'spending', '🧾', 94, true, true, 'savings', 0
where not exists (select 1 from public.pf_funds where slug = 'taxes');

insert into public.pf_categories (fund_id, name)
select id, 'Estimated tax payments' from public.pf_funds where slug = 'taxes'
on conflict (fund_id, name) do nothing;

-- Estimated taxes are due Apr 15, Jun 15, Sep 15 and Jan 15 (for the year before).
insert into public.pf_bills (name, payee_key, frequency, month_due, day_due, fund_id, category_id, vendor, url, notes)
select 'Estimated taxes (' || v.label || ')', public.pf_payee_key('IRS USATAXPYMT'), 'yearly', v.m, 15, f.id, c.id,
       'IRS and Colorado Revenue Online', 'https://www.irs.gov/payments/direct-pay',
       'Federal at irs.gov/payments; Colorado at Revenue Online (tax.colorado.gov).'
  from public.pf_funds f
  join public.pf_categories c on c.fund_id = f.id and c.name = 'Estimated tax payments'
  cross join (values ('1st payment', 4), ('2nd payment', 6), ('3rd payment', 9), ('4th payment', 1)) v(label, m)
 where f.slug = 'taxes'
   and not exists (select 1 from public.pf_bills b where b.fund_id = f.id);

-- Keep the fund's monthly amount and the four payments in step with the estimate.
-- Earlier months keep what they had; this month changes by the difference, so money given to it stays.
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
  v_amount := (e->>'federal_quarter_cents')::int + (e->>'state_quarter_cents')::int;
  v_parts := jsonb_build_array(
    jsonb_build_object('label', 'Federal (IRS)', 'amount_cents', (e->>'federal_quarter_cents')::int),
    jsonb_build_object('label', 'Colorado', 'amount_cents', (e->>'state_quarter_cents')::int));
  update public.pf_bills b set amount_cents = v_amount, parts = v_parts
   where b.fund_id = f.id and b.archived_at is null
     and (b.amount_cents, b.parts) is distinct from (v_amount, v_parts);
end $$;
revoke execute on function public.pf_sync_tax_budget() from public, anon, authenticated;

-- For the app: brings the fund up to date (a new tax year starts in January with nothing else changing).
create or replace function public.pf_refresh_taxes() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  perform public.pf_sync_tax_budget();
end $$;
revoke execute on function public.pf_refresh_taxes() from public, anon;
grant execute on function public.pf_refresh_taxes() to authenticated;

create or replace function public.pf_taxes_follow_pay() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin perform public.pf_sync_tax_budget(); return null; end $$;
create trigger pf_income_sources_taxes after insert or update or delete on public.pf_income_sources
  for each statement execute function public.pf_taxes_follow_pay();
create trigger pf_settings_taxes after update of tax_children on public.pf_settings
  for each statement execute function public.pf_taxes_follow_pay();

select public.pf_sync_tax_budget();
