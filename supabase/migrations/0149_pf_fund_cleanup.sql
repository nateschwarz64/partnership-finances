-- Clearer funds (Nate, Dec 20):
--   Health + Shopping -> "Health & personal care" with lines Health, Personal care, Clothing.
--   Baby -> "Kids" (Supplies, Clothes, Gifts & toys); Mom's health joins Health.
--   Misc goes away; its purchases go back to To sort for a real home.
--   Travel and Christmas are saving funds: a monthly set-aside that builds up.

-- A saving fund keeps what it doesn't spend and never shows as running ahead.
-- Saving goals were the only kind so far; a saving fund can now also have no goal and be open any time (Travel).
alter table public.pf_funds add column saving boolean not null default false;
update public.pf_funds set saving = true, carry_over = true where goal_cents is not null;

-- Move everything sorted into one line over to another, then put the old line away.
create function pg_temp.merge_line(p_from uuid, p_to uuid) returns void language plpgsql as $$
declare f uuid := (select fund_id from public.pf_categories where id = p_to);
begin
  if p_from is null or p_to is null or p_from = p_to then return; end if;
  update public.pf_transactions set category_id = p_to, fund_id = f where category_id = p_from;
  update public.pf_transactions set guess_category_id = p_to, guess_fund_id = f where guess_category_id = p_from;
  update public.pf_rules set category_id = p_to, fund_id = f where category_id = p_from;
  update public.pf_bills set category_id = p_to, fund_id = f where category_id = p_from;
  update public.pf_wars set category_id = p_to where category_id = p_from;
  update public.pf_categories set archived_at = now() where id = p_from;
end $$;

-- Move a line (and everything in it) to another fund under a new name.
create function pg_temp.move_line(p_cat uuid, p_fund uuid, p_name text) returns void language plpgsql as $$
begin
  if p_cat is null then return; end if;
  update public.pf_categories set fund_id = p_fund, name = p_name, updated_at = now() where id = p_cat;
  update public.pf_transactions set fund_id = p_fund where category_id = p_cat;
  update public.pf_transactions set guess_fund_id = p_fund where guess_category_id = p_cat;
  update public.pf_rules set fund_id = p_fund where category_id = p_cat;
  update public.pf_bills set fund_id = p_fund where category_id = p_cat;
end $$;

create function pg_temp.line(p_slug text, p_name text) returns uuid language sql as $$
  select c.id from public.pf_categories c join public.pf_funds f on f.id = c.fund_id
   where f.slug = p_slug and lower(c.name) = lower(p_name) and c.archived_at is null limit 1
$$;

do $$
declare
  this_month date := date_trunc('month', public.today_mt())::date;
  health uuid := (select id from public.pf_funds where slug = 'health');
  shop uuid := (select id from public.pf_funds where slug = 'shop');
  baby uuid := (select id from public.pf_funds where slug = 'baby');
  misc uuid := (select id from public.pf_funds where slug = 'misc');
  fun uuid := (select id from public.pf_funds where slug = 'fun');
  xmas uuid; xmas_spent int; health_line uuid; supplies uuid; gifts uuid;
begin
  -- ---------- Health & personal care ----------
  if health is not null then
    update public.pf_funds set name = 'Health & personal care', updated_at = now() where id = health;
    update public.pf_categories set name = 'Health', updated_at = now() where id = pg_temp.line('health', 'Other Health');
    perform pg_temp.move_line(pg_temp.line('shop', 'Clothing/toiletries'), health, 'Clothing');
    insert into public.pf_categories (fund_id, name) values (health, 'Health'), (health, 'Personal care'), (health, 'Clothing')
    on conflict (fund_id, name) do nothing;
    health_line := pg_temp.line('health', 'Health');
    -- Shopping's budget joins it, from this month on.
    if shop is not null then
      update public.pf_funds set monthly_budget_cents = monthly_budget_cents + (select monthly_budget_cents from public.pf_funds where id = shop) where id = health;
      insert into public.pf_budget_months (month, fund_id, budget_cents)
      select bm.month, health, bm.budget_cents from public.pf_budget_months bm where bm.fund_id = shop and bm.month >= this_month
      on conflict (month, fund_id) do update set budget_cents = public.pf_budget_months.budget_cents + excluded.budget_cents;
      update public.pf_wars set fund_id = null, category_id = pg_temp.line('health', 'Clothing') where fund_id = shop;
      update public.pf_funds set archived_at = now(), spare_rank = null where id = shop;
    end if;
  end if;

  -- ---------- Kids ----------
  if baby is not null then
    update public.pf_funds set name = 'Kids', icon = '🧸', updated_at = now() where id = baby;
    perform pg_temp.merge_line(pg_temp.line('baby', 'Mom''s Health'), health_line);
    update public.pf_categories set name = 'Supplies', updated_at = now() where id = pg_temp.line('baby', 'Practical');
    update public.pf_categories set name = 'Gifts & toys', updated_at = now() where id = pg_temp.line('baby', 'Presents');
    insert into public.pf_categories (fund_id, name) values (baby, 'Supplies'), (baby, 'Clothes'), (baby, 'Gifts & toys')
    on conflict (fund_id, name) do nothing;
    supplies := pg_temp.line('baby', 'Supplies');
    perform pg_temp.merge_line(pg_temp.line('baby', 'Decorations'), supplies);
  end if;

  -- ---------- Misc ----------
  if misc is not null then
    update public.pf_transactions set fund_id = null, category_id = null, status = 'to_sort', auto_sorted = false
     where fund_id = misc and status <> 'split';
    update public.pf_transactions set guess_fund_id = null, guess_category_id = null where guess_fund_id = misc;
    delete from public.pf_rules where fund_id = misc;
    update public.pf_bills set fund_id = null, category_id = null where fund_id = misc;
    update public.pf_categories set archived_at = now() where fund_id = misc and archived_at is null;
    update public.pf_funds set archived_at = now(), spare_rank = null where id = misc;
  end if;

  -- ---------- Travel: saves every month, spend any time ----------
  update public.pf_funds set saving = true, carry_over = true, goal_cents = null, opens_month = null, spare_rank = null, updated_at = now()
   where slug = 'travel';

  -- ---------- Christmas: about $350 a year, saved monthly, opens in December ----------
  insert into public.pf_funds (slug, name, kind, carry_over, saving, goal_cents, opens_month, monthly_budget_cents, color, icon, sort)
  values ('christmas', 'Christmas', 'spending', true, true, 35000, 12, 3000, '#3FA36B', '🎄', 100)
  on conflict (slug) do nothing;
  xmas := (select id from public.pf_funds where slug = 'christmas');
  -- This December's Christmas spending came out of Fun's budget, so that much of Fun's budget goes with it.
  select coalesce(-sum(t.amount_cents), 0)::int into xmas_spent from public.pf_transactions t
   where t.category_id in (pg_temp.line('fun', 'Christmas'), pg_temp.line('fun', 'Christmas Light Show'))
     and t.month = this_month and t.status <> 'review';
  perform pg_temp.move_line(pg_temp.line('fun', 'Christmas'), xmas, 'Gifts & celebrating');
  perform pg_temp.move_line(pg_temp.line('fun', 'Christmas Light Show'), xmas, 'Light show');
  insert into public.pf_categories (fund_id, name) values (xmas, 'Gifts & celebrating'), (xmas, 'Light show')
  on conflict (fund_id, name) do nothing;
  if fun is not null and xmas_spent > 0 then
    insert into public.pf_budget_months (month, fund_id, budget_cents)
    values (this_month, fun, greatest(0, public.pf_budget_for(this_month, fun) - xmas_spent))
    on conflict (month, fund_id) do update set budget_cents = excluded.budget_cents;
  end if;
  insert into public.pf_budget_months (month, fund_id, budget_cents) values (this_month, xmas, greatest(xmas_spent, 0))
  on conflict (month, fund_id) do nothing;
end $$;

-- Each saving fund's balance as of a month: everything put in since it started, minus what was spent since then.
create or replace function public.pf_goal_balances(p_month date)
returns table (fund_id uuid, put_in_cents int, spent_cents int, spent_this_month_cents int)
language sql stable security invoker set search_path = public, pg_temp as $$
  with f as (
    select id, greatest((select budget_start from public.pf_settings where id = 1), date_trunc('month', created_at)::date) as start
      from public.pf_funds where saving and archived_at is null
  )
  select f.id,
    coalesce((select sum(public.pf_budget_for(mm::date, f.id))
                from generate_series(f.start, p_month, interval '1 month') mm), 0)::int,
    coalesce((select -sum(t.amount_cents) from public.pf_transactions t
               where t.fund_id = f.id and t.month >= f.start and t.month <= p_month and t.status <> 'review'), 0)::int,
    coalesce((select -sum(t.amount_cents) from public.pf_transactions t
               where t.fund_id = f.id and t.month = p_month and t.status <> 'review'), 0)::int
  from f
  where public.is_member()
$$;
