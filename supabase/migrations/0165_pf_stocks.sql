-- Stock someone else owns that we keep an eye on (one of the kids' shares). Only the total market value is shown.
-- It's their money: never counted in checking, savings, "Can we do this?" or the budget.
-- The app asks the pf-stock-prices function for today's price; it saves it here with pf_set_stock_price.
create table public.pf_stocks (
  id uuid primary key default gen_random_uuid(),
  owner text not null check (length(trim(owner)) > 0),       -- whose it is, typed in the app
  ticker text not null check (ticker ~ '^[A-Z0-9.\-^=]{1,15}$'),
  shares numeric(20, 6) not null check (shares > 0),
  price numeric(14, 4) check (price > 0),                     -- last price per share we got
  priced_at timestamptz,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.pf_stocks enable row level security;
create policy member_all on public.pf_stocks for all to authenticated using (public.is_member()) with check (public.is_member());
-- Removing one can be undone (More > Removed items), like everything else.
create trigger pf_remember_removed before delete on public.pf_stocks for each row execute function public.pf_remember_removed();

-- A new price for every holding of that ticker. Called by the price function as the signed-in person.
create or replace function public.pf_set_stock_price(p_ticker text, p_price numeric, p_at timestamptz default now()) returns int
language plpgsql security invoker set search_path = public, pg_temp as $$
declare n int;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  if p_price is null or p_price <= 0 then raise exception 'That price doesn''t look right'; end if;
  update public.pf_stocks set price = round(p_price, 4), priced_at = coalesce(p_at, now()) where ticker = upper(trim(p_ticker));
  get diagnostics n = row_count;
  return n;
end $$;

-- Market value per owner: shares x last price, added up. priced_at is the oldest price in it;
-- unpriced counts holdings with no price yet (left out of the value).
create or replace function public.pf_stock_values() returns table (owner text, value_cents bigint, priced_at timestamptz, unpriced int)
language sql stable security invoker set search_path = public, pg_temp as $$
  select s.owner,
         coalesce(round(sum(s.shares * s.price) * 100), 0)::bigint,
         min(s.priced_at),
         (count(*) filter (where s.price is null))::int
    from public.pf_stocks s
   group by s.owner
   order by s.owner
$$;
