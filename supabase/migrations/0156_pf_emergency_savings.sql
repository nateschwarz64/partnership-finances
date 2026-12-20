-- Emergency savings (6 months of spending) as a Saving up goal, replacing the separate cushion setting (Nate, Dec 20).
-- Its progress is the real money in the savings accounts; its monthly set-aside (and anything assigned to it)
-- is money still to move from checking to savings. Extra money no longer moves between funds: it shows up on
-- "Where our money is" with no job yet, and "Where extra money goes" (the old spare-money order) suggests where to put it.
insert into public.pf_funds (slug, name, kind, icon, sort, saving, carry_over, kept_in, monthly_budget_cents, goal_cents)
select 'emergency', 'Emergency savings', 'spending', '🛟', 95, true, true, 'savings', 0,
       nullif((select cushion_cents from public.pf_settings where id = 1), 0)
where not exists (select 1 from public.pf_funds where slug = 'emergency');

insert into public.pf_categories (fund_id, name)
select id, 'Moved to emergency savings' from public.pf_funds where slug = 'emergency'
on conflict (fund_id, name) do nothing;

alter table public.pf_settings drop column cushion_cents;

-- Where extra money goes: emergency savings first, no limit. Other funds can be added back on the page.
update public.pf_funds set spare_rank = null, spare_cap_cents = null where spare_rank is not null;
update public.pf_funds set spare_rank = 1 where slug = 'emergency';

-- Extra money can be given to any everyday fund or goal, not only savings.
create or replace function public.pf_assign_money(p_month date, p_fund uuid, p_cents int, p_note text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  if p_cents <= 0 then raise exception 'Pick an amount'; end if;
  if not exists (select 1 from public.pf_funds where id = p_fund and archived_at is null and kind = 'spending') then
    raise exception 'Pick a fund or saving goal';
  end if;
  perform public.pf_shift_budget(p_month, p_fund, p_cents);
  insert into public.pf_budget_moves (month, from_fund, to_fund, amount_cents, kind, note)
  values (p_month, null, p_fund, p_cents, 'assign', nullif(p_note, ''));
end $$;
