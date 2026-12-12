-- Moving budget between funds within a month (cover an overspent fund, give away spare),
-- and the order spare money goes in, decided ahead of time.

-- Where spare money goes, in order (null = not a destination). Optional "up to" per month.
alter table public.pf_funds add column spare_rank int, add column spare_cap_cents int check (spare_cap_cents is null or spare_cap_cents >= 0);
update public.pf_funds set spare_rank = 1, spare_cap_cents = 10000 where slug = 'give';
update public.pf_funds set spare_rank = 2, spare_cap_cents = 10000 where slug = 'fun';
update public.pf_funds set spare_rank = 3, spare_cap_cents = null where slug = 'save';

create table public.pf_budget_moves (
  id uuid primary key default gen_random_uuid(),
  month date not null check (month = date_trunc('month', month)::date),
  from_fund uuid not null references public.pf_funds(id),
  to_fund uuid not null references public.pf_funds(id),
  amount_cents int not null check (amount_cents > 0),
  kind text not null default 'move' check (kind in ('move','cover','close')),
  note text,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (from_fund <> to_fund)
);
create index pf_budget_moves_month on public.pf_budget_moves (month);
alter table public.pf_budget_moves enable row level security;
create policy member_read on public.pf_budget_moves for select to authenticated using (public.is_member());

-- The budget a fund has in a month (its own number for that month, else its usual budget).
create or replace function public.pf_budget_for(p_month date, p_fund uuid) returns int
language sql stable set search_path = public, pg_temp as $$
  select coalesce((select budget_cents from public.pf_budget_months where month = p_month and fund_id = p_fund),
                  (select monthly_budget_cents from public.pf_funds where id = p_fund))
$$;

create or replace function public.pf_shift_budget(p_month date, p_fund uuid, p_delta int) returns void
language plpgsql set search_path = public, pg_temp as $$
declare b int := public.pf_budget_for(p_month, p_fund) + p_delta;
begin
  if b < 0 then raise exception '% only has % budgeted this month',
    (select name from public.pf_funds where id = p_fund), to_char((b - p_delta) / 100.0, 'FM$999,990.00'); end if;
  insert into public.pf_budget_months (month, fund_id, budget_cents) values (p_month, p_fund, b)
  on conflict (month, fund_id) do update set budget_cents = excluded.budget_cents;
end $$;

-- Several moves at once (all or nothing). moves: [{ from, to, amount_cents, note }]
create or replace function public.pf_move_money(p_month date, p_kind text, p_moves jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare m jsonb; n int := 0;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  for m in select * from jsonb_array_elements(p_moves) loop
    if (m->>'amount_cents')::int <= 0 then continue; end if;
    perform public.pf_shift_budget(p_month, (m->>'from')::uuid, -(m->>'amount_cents')::int);
    perform public.pf_shift_budget(p_month, (m->>'to')::uuid, (m->>'amount_cents')::int);
    insert into public.pf_budget_moves (month, from_fund, to_fund, amount_cents, kind, note)
    values (p_month, (m->>'from')::uuid, (m->>'to')::uuid, (m->>'amount_cents')::int, p_kind, nullif(m->>'note', ''));
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.pf_undo_move(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare mv public.pf_budget_moves;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  select * into mv from public.pf_budget_moves where id = p_id;
  if mv.id is null then return; end if;
  perform public.pf_shift_budget(mv.month, mv.to_fund, -mv.amount_cents);
  perform public.pf_shift_budget(mv.month, mv.from_fund, mv.amount_cents);
  delete from public.pf_budget_moves where id = p_id;
end $$;

revoke all on function public.pf_move_money(date, text, jsonb), public.pf_undo_move(uuid),
  public.pf_shift_budget(date, uuid, int) from public, anon;
grant execute on function public.pf_move_money(date, text, jsonb), public.pf_undo_move(uuid) to authenticated;
