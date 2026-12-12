-- Partnership & Finances, part 1: budget core.
-- Lives in Home HQ's Supabase project. Every table and function starts with pf_
-- so nothing collides with Home HQ. Logins reuse Home HQ's public.is_member().
-- Money is in cents. Bank amounts are stored exactly as the bank gives them:
-- negative = money out, positive = money in. Dates are Mountain time.

-- ---------- settings (one row) ----------
create table public.pf_settings (
  id int primary key default 1 check (id = 1),
  support_goal_cents int not null default 400000,
  paycheck_early_days int not null default 7,       -- income this close to month end counts for next month
  budget_start date not null default date '2026-01-01',
  ingest_token_hash text,                            -- sha256 of the importer's secret; set by Nate
  updated_at timestamptz not null default now()
);
insert into public.pf_settings (id) values (1);

-- ---------- accounts (Chase card, Schwab, BluPeak) ----------
create table public.pf_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  kind text not null default 'checking' check (kind in ('checking','savings','card','loan','other')),
  last4 text,                                         -- how alert emails name the account
  balance_cents int,
  balance_on date,
  sort int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- funds and categories ----------
create table public.pf_funds (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,                          -- old Home Base FundID (food, fun, give, ...)
  name text not null,
  kind text not null default 'spending' check (kind in ('spending','income','transfer')),
  monthly_budget_cents int not null default 0 check (monthly_budget_cents >= 0),
  carry_over boolean not null default false,
  color text,
  icon text,
  sort int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.pf_categories (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references public.pf_funds(id),
  name text not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (fund_id, name)
);

-- A fund's budget for one month (set when a month plan is approved; falls back to monthly_budget_cents).
create table public.pf_budget_months (
  month date not null check (month = date_trunc('month', month)::date),
  fund_id uuid not null references public.pf_funds(id),
  budget_cents int not null check (budget_cents >= 0),
  primary key (month, fund_id)
);

-- ---------- transactions ----------
create table public.pf_transactions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references public.pf_accounts(id),
  tx_date date not null,
  post_date date,
  month date not null,                                -- budget month (set by trigger)
  amount_cents int not null,                          -- signed, as the bank gives it
  description text not null default '',
  memo text,
  payee_key text not null default '',                 -- normalised store name used for guessing and matching
  fund_id uuid references public.pf_funds(id),
  category_id uuid references public.pf_categories(id),
  guess_fund_id uuid references public.pf_funds(id),
  guess_category_id uuid references public.pf_categories(id),
  status text not null default 'to_sort' check (status in ('to_sort','sorted','review')),
  duplicate_of uuid references public.pf_transactions(id),
  split_of uuid references public.pf_transactions(id) on delete cascade,
  source text not null default 'manual' check (source in ('alert','csv','manual')),
  import_key text unique,                             -- alert message id or statement line key
  confirmed_by_statement boolean not null default false,
  note text,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pf_tx_month on public.pf_transactions (month);
create index pf_tx_status on public.pf_transactions (status) where status <> 'sorted';
create index pf_tx_match on public.pf_transactions (account_id, amount_cents, tx_date);

-- Learned "this store goes to this fund/category" rules. Updated every time a purchase is sorted.
create table public.pf_rules (
  payee_key text primary key,
  fund_id uuid not null references public.pf_funds(id),
  category_id uuid references public.pf_categories(id),
  hits int not null default 1,
  updated_at timestamptz not null default now()
);

-- Expected bills (yearly memberships, insurance, subscriptions).
create table public.pf_bills (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  payee_key text,
  amount_cents int not null default 0,
  frequency text not null default 'monthly' check (frequency in ('monthly','quarterly','semiannual','yearly')),
  month_due int check (month_due between 1 and 12),
  day_due int check (day_due between 1 and 31),
  fund_id uuid references public.pf_funds(id),
  category_id uuid references public.pf_categories(id),
  autopay boolean not null default false,
  save_from date,
  link text,
  notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- helpers ----------
-- "AMAZON MKTPL*2K4L19 Amzn.com/bill WA" -> "amazon mktpl"; "SQ *BLUE BOTTLE #123" -> "blue bottle"
create or replace function public.pf_payee_key(p text) returns text
language sql immutable as $$
  select array_to_string((regexp_split_to_array(trim(
           regexp_replace(
             regexp_replace(lower(coalesce(p, '')), '^(sq|tst|sp|pp|paypal|dd|py)\s*\*\s*', ''),  -- payment-processor prefixes
             '[^a-z&]+', ' ', 'g')), ' '))[1:2], ' ')
$$;

create or replace function public.pf_tx_before() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare early int; f public.pf_funds;
begin
  new.payee_key := public.pf_payee_key(coalesce(nullif(new.memo, ''), new.description));
  if new.fund_id is not null then select * into f from public.pf_funds where id = new.fund_id; end if;
  select paycheck_early_days into early from public.pf_settings where id = 1;
  new.month := date_trunc('month', new.tx_date)::date;
  -- Paychecks that land a few days early count for the month they're meant for.
  if new.amount_cents > 0 and f.kind = 'income'
     and new.tx_date > (date_trunc('month', new.tx_date) + interval '1 month' - make_interval(days => coalesce(early, 7)))::date then
    new.month := (date_trunc('month', new.tx_date) + interval '1 month')::date;
  end if;
  if new.fund_id is not null and new.status = 'to_sort'
     and (new.category_id is not null or f.kind <> 'spending') then
    new.status := 'sorted';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger pf_tx_before before insert or update on public.pf_transactions
  for each row execute function public.pf_tx_before();

create or replace function public.pf_touch() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
do $$ declare t text; begin
  foreach t in array array['pf_settings','pf_accounts','pf_funds','pf_categories','pf_bills']
  loop execute format('create trigger %I_touch before update on public.%I for each row execute function public.pf_touch()', t, t); end loop;
end $$;

-- Best guess for a new purchase: a learned rule, then an expected bill with a close amount.
create or replace function public.pf_guess(p_payee_key text, p_amount int, out fund_id uuid, out category_id uuid)
language sql stable set search_path = public, pg_temp as $$
  select g.fund_id, g.category_id from (
    select r.fund_id, r.category_id, 1 as pri from public.pf_rules r where r.payee_key = p_payee_key
    union all
    select b.fund_id, b.category_id, 2 from public.pf_bills b
     where b.archived_at is null and b.fund_id is not null and b.payee_key = p_payee_key
       and abs(abs(p_amount) - b.amount_cents) <= greatest(b.amount_cents * 0.15, 100)
  ) g order by g.pri limit 1
$$;

-- Money between our own accounts (card payments, Venmo between us, transfers) isn't spending.
create or replace function public.pf_is_transfer(p_desc text) returns boolean
language sql immutable as $$
  select lower(coalesce(p_desc, '')) ~ '(payment thank you|autopay|online transfer|transfer (to|from)|venmo|schwab|blupeak|chase credit crd|epay)'
$$;

-- ---------- importing ----------
-- Adds bank lines (from alert emails or a statement CSV). Skips exact repeats by import_key,
-- links a statement line to the alert that already brought it in, and holds look-alikes for review.
-- rows: [{ key, account, date, post_date, amount_cents, description, memo }]
create or replace function public.pf_import_rows(p_source text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r jsonb; acct uuid; amt int; d date; k text; pk text; existing uuid; lookalike uuid; g record; transfer uuid;
  added int := 0; skipped int := 0; matched int := 0; held int := 0;
begin
  if coalesce(current_setting('pf.ingest', true), '') <> 'on' and not public.is_member() then raise exception 'Not allowed'; end if;
  if p_source not in ('alert','csv','manual') then raise exception 'Unknown source %', p_source; end if;
  select id into transfer from public.pf_funds where kind = 'transfer' and archived_at is null order by sort limit 1;
  for r in select * from jsonb_array_elements(p_rows) loop
    k := nullif(r->>'key', '');
    if k is not null and exists (select 1 from public.pf_transactions where import_key = k) then skipped := skipped + 1; continue; end if;
    select id into acct from public.pf_accounts
     where archived_at is null and (lower(name) = lower(r->>'account') or last4 = r->>'account') limit 1;
    amt := (r->>'amount_cents')::int;
    d := (r->>'date')::date;
    pk := public.pf_payee_key(coalesce(nullif(r->>'memo', ''), r->>'description'));

    -- Same account and amount within 4 days, from the other source: it's the same purchase.
    select id into existing from public.pf_transactions t
     where (t.account_id is null or acct is null or t.account_id = acct) and t.amount_cents = amt
       and abs(t.tx_date - d) <= 4 and t.source <> p_source and t.split_of is null
       and not t.confirmed_by_statement
     order by abs(t.tx_date - d) limit 1;
    if existing is not null then
      update public.pf_transactions set
        confirmed_by_statement = confirmed_by_statement or p_source = 'csv',
        post_date = coalesce((r->>'post_date')::date, post_date),
        description = case when p_source = 'csv' then coalesce(r->>'description', description) else description end
      where id = existing;
      matched := matched + 1;
      continue;
    end if;

    select * into g from public.pf_guess(pk, amt);
    -- Same store and amount within 4 days from the same source: hold so we can check it isn't a repeat.
    select t.id into lookalike from public.pf_transactions t where t.payee_key = pk and t.amount_cents = amt
       and abs(t.tx_date - d) <= 4 and t.split_of is null limit 1;
    insert into public.pf_transactions
      (account_id, tx_date, post_date, amount_cents, description, memo, source, import_key,
       confirmed_by_statement, fund_id, guess_fund_id, guess_category_id, status, duplicate_of)
    values
      (acct, d, (r->>'post_date')::date, amt, coalesce(r->>'description', ''), r->>'memo', p_source, k,
       p_source = 'csv',
       case when public.pf_is_transfer(coalesce(r->>'description', '') || ' ' || coalesce(r->>'memo', '')) then transfer end,
       g.fund_id, g.category_id,
       case when lookalike is not null then 'review' else 'to_sort' end, lookalike);
    added := added + 1;
    if lookalike is not null then held := held + 1; end if;
  end loop;
  return jsonb_build_object('added', added, 'skipped', skipped, 'matched', matched, 'held', held);
end $$;

-- The hourly email importer calls this with its secret (no login). Only it can use it.
create or replace function public.pf_ingest_alerts(p_token text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare h text;
begin
  select ingest_token_hash into h from public.pf_settings where id = 1;
  if h is null or encode(digest(p_token, 'sha256'), 'hex') <> h then raise exception 'Not allowed'; end if;
  perform set_config('pf.ingest', 'on', true);
  return public.pf_import_rows('alert', p_rows);
end $$;
revoke all on function public.pf_ingest_alerts(text, jsonb) from public;
grant execute on function public.pf_ingest_alerts(text, jsonb) to anon, authenticated;
revoke all on function public.pf_import_rows(text, jsonb) from public, anon;
grant execute on function public.pf_import_rows(text, jsonb) to authenticated;

-- Sort one or many purchases, and remember the choice for next time.
create or replace function public.pf_sort(p_ids uuid[], p_fund uuid, p_category uuid)
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  -- The row trigger marks each one sorted once it has a fund (and a category for spending funds).
  update public.pf_transactions set fund_id = p_fund, category_id = p_category,
         status = case when status = 'review' then 'to_sort' else status end, duplicate_of = null
   where id = any(p_ids);
  get diagnostics n = row_count;
  insert into public.pf_rules (payee_key, fund_id, category_id)
  select distinct on (payee_key) payee_key, p_fund, p_category from public.pf_transactions
   where id = any(p_ids) and payee_key <> ''
  on conflict (payee_key) do update set fund_id = excluded.fund_id, category_id = excluded.category_id,
     hits = public.pf_rules.hits + 1, updated_at = now();
  return n;
end $$;

-- ---------- views ----------
-- One row per fund per month: budget, spent, and how far through the month we are.
create or replace view public.pf_v_fund_months with (security_invoker = true) as
with months as (
  select distinct month from public.pf_transactions
  union select date_trunc('month', public.today_mt())::date
),
spent as (
  select t.month, t.fund_id, -sum(t.amount_cents)::int as spent_cents, count(*)::int as purchases
    from public.pf_transactions t where t.fund_id is not null and t.status <> 'review'
   group by 1, 2
)
select m.month, f.id as fund_id, f.slug, f.name, f.color, f.icon, f.sort, f.carry_over,
       coalesce(bm.budget_cents, f.monthly_budget_cents) as budget_cents,
       coalesce(s.spent_cents, 0) as spent_cents,
       coalesce(s.purchases, 0) as purchases,
       case when coalesce(bm.budget_cents, f.monthly_budget_cents) > 0
            then round(100.0 * coalesce(s.spent_cents, 0) / coalesce(bm.budget_cents, f.monthly_budget_cents))::int end as pct_spent,
       case when m.month < date_trunc('month', public.today_mt())::date then 100
            when m.month > public.today_mt() then 0
            else round(100.0 * extract(day from public.today_mt())
                 / extract(day from (m.month + interval '1 month' - interval '1 day')))::int end as pct_month
  from months m
  cross join public.pf_funds f
  left join public.pf_budget_months bm on bm.month = m.month and bm.fund_id = f.id
  left join spent s on s.month = m.month and s.fund_id = f.id
 where f.kind = 'spending' and f.archived_at is null;

-- ---------- security ----------
do $$ declare t text; begin
  foreach t in array array['pf_settings','pf_accounts','pf_funds','pf_categories','pf_budget_months','pf_transactions','pf_rules','pf_bills']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy member_all on public.%I for all to authenticated using (public.is_member()) with check (public.is_member())', t);
  end loop;
end $$;
-- The importer's secret hash is never readable or writable from the app; set it through pf_set_ingest_token.
revoke all on public.pf_settings from anon, authenticated;
grant select (id, support_goal_cents, paycheck_early_days, budget_start, updated_at) on public.pf_settings to authenticated;
grant update (support_goal_cents, paycheck_early_days, budget_start) on public.pf_settings to authenticated;

create or replace function public.pf_set_ingest_token(p_token text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  if length(coalesce(p_token, '')) < 24 then raise exception 'Use a longer secret'; end if;
  update public.pf_settings set ingest_token_hash = encode(digest(p_token, 'sha256'), 'hex') where id = 1;
end $$;
revoke all on function public.pf_set_ingest_token(text) from public, anon;
grant execute on function public.pf_set_ingest_token(text) to authenticated;
revoke all on function public.pf_sort(uuid[], uuid, uuid) from public, anon;
grant execute on function public.pf_sort(uuid[], uuid, uuid) to authenticated;
