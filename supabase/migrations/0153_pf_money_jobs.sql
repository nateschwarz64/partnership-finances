-- Where our money is: every dollar in checking and savings has a job (Nate, Dec 20).
-- The app lists the jobs; whatever is left "hasn't been given a job yet" and is the only money
-- a one-off ("Can we do this?") may use. Nothing here pools fund leftovers.

-- Which kind of account a saving goal's (or held money's) dollars sit in.
alter table public.pf_funds add column kept_in text not null default 'checking' check (kept_in in ('checking','savings'));

-- Emergency cushion kept in savings: never counted as free money.
alter table public.pf_settings add column cushion_cents int not null default 0 check (cushion_cents >= 0);
grant select (cushion_cents) on public.pf_settings to authenticated;
grant update (cushion_cents) on public.pf_settings to authenticated;

-- Each account's balance today: the balance typed in, plus bank lines dated after that day.
-- A card's balance is what we owe, so purchases (negative lines) raise it and payments lower it.
create or replace function public.pf_account_today()
returns table (account_id uuid, name text, kind text, typed_cents int, typed_on date, since_cents int, today_cents int)
language sql stable security invoker set search_path = public, pg_temp as $$
  select a.id, a.name, a.kind, a.balance_cents, a.balance_on, s.cents,
         case when a.balance_cents is null then null
              when a.kind in ('card','loan') then a.balance_cents - s.cents
              else a.balance_cents + s.cents end
    from public.pf_accounts a
    cross join lateral (
      select coalesce(sum(t.amount_cents), 0)::int as cents from public.pf_transactions t
       where t.account_id = a.id and a.balance_on is not null and t.tx_date > a.balance_on
         and t.duplicate_of is null and t.split_of is null
    ) s
   where a.archived_at is null and a.kind in ('checking','savings','card') and public.is_member()
   order by a.sort
$$;
grant execute on function public.pf_account_today() to authenticated;

-- Giving money with no job a job: adds it to a saving goal (or Savings / Investments) this month.
-- Logged as a move with no "from" fund so it shows in the month's moves and can be undone.
alter table public.pf_budget_moves alter column from_fund drop not null;
alter table public.pf_budget_moves drop constraint pf_budget_moves_kind_check;
alter table public.pf_budget_moves add constraint pf_budget_moves_kind_check check (kind in ('move','cover','close','assign'));
alter table public.pf_budget_moves add constraint pf_budget_moves_from_check check ((kind = 'assign') = (from_fund is null));

create or replace function public.pf_assign_money(p_month date, p_fund uuid, p_cents int, p_note text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  if p_cents <= 0 then raise exception 'Pick an amount'; end if;
  if not exists (select 1 from public.pf_funds where id = p_fund and archived_at is null and (saving or slug = 'save')) then
    raise exception 'Money can only go to a saving goal or Savings';
  end if;
  perform public.pf_shift_budget(p_month, p_fund, p_cents);
  insert into public.pf_budget_moves (month, from_fund, to_fund, amount_cents, kind, note)
  values (p_month, null, p_fund, p_cents, 'assign', nullif(p_note, ''));
end $$;

create or replace function public.pf_undo_move(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare mv public.pf_budget_moves;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  select * into mv from public.pf_budget_moves where id = p_id;
  if mv.id is null then return; end if;
  perform public.pf_shift_budget(mv.month, mv.to_fund, -mv.amount_cents);
  if mv.from_fund is not null then perform public.pf_shift_budget(mv.month, mv.from_fund, mv.amount_cents); end if;
  delete from public.pf_budget_moves where id = p_id;
end $$;

revoke all on function public.pf_assign_money(date, uuid, int, text) from public, anon;
grant execute on function public.pf_assign_money(date, uuid, int, text) to authenticated;
