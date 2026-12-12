-- Partnership & Finances, part 2: partners and gifts, and a one-time import of the old Home Base Sheet.
-- The import runs in Nate's browser: the file goes straight to this database.

create table public.pf_partners (
  id uuid primary key default gen_random_uuid(),
  first_name text not null default '',
  last_name text not null default '',
  is_org boolean not null default false,
  email text, phone text, address text,
  preferred_contact text,                       -- Text, Call, Email, Signal...
  stage text,                                   -- Prospect, Partner, ...
  prays boolean not null default false,
  gives_monthly boolean not null default false,
  gives_occasionally boolean not null default false,
  in_signal boolean not null default false,
  in_email_list boolean not null default false,
  birthday date, anniversary date,
  last_contact_on date,
  notes text,
  tags text[] not null default '{}',
  bank_match text,                              -- words on a bank deposit that mean this partner gave
  details jsonb not null default '{}',          -- how met, connected by, church, best time...
  legacy_id text unique,                        -- old Home Base PartnerID (import only)
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A monthly commitment ("$100 a month from March").
create table public.pf_pledges (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.pf_partners(id),
  amount_cents int not null check (amount_cents >= 0),
  start_date date, end_date date,
  method text, notes text,
  legacy_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Money actually received.
create table public.pf_gifts (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid references public.pf_partners(id),
  donor_name text,
  gift_date date not null,
  amount_cents int not null,
  kind text not null default 'one_time' check (kind in ('monthly','one_time')),
  method text, source text, notes text,
  import_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pf_gifts_date on public.pf_gifts (gift_date);

-- Conversations, prayer requests and anything else worth remembering about a partner.
create table public.pf_partner_notes (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.pf_partners(id) on delete cascade,
  noted_on date not null default public.today_mt(),
  kind text not null default 'note',            -- note, text, call, meeting, email, prayer
  note text not null,
  legacy_id text unique,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['pf_partners','pf_pledges','pf_gifts']
  loop execute format('create trigger %I_touch before update on public.%I for each row execute function public.pf_touch()', t, t); end loop;
  foreach t in array array['pf_partners','pf_pledges','pf_gifts','pf_partner_notes']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy member_all on public.%I for all to authenticated using (public.is_member()) with check (public.is_member())', t);
  end loop;
end $$;

-- One-time import. Everything arrives as plain names (fund slug, category name, partner legacy id).
-- Safe to run twice: rows already brought in are skipped.
create or replace function public.pf_import_home_base(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r jsonb; f uuid; c uuid; pid uuid; acct uuid; start date;
  n_tx int := 0; n_tx_skip int := 0; n_cat int := 0; n_partners int := 0; n_gifts int := 0; n_pledges int := 0; n_notes int := 0;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  select budget_start into start from public.pf_settings where id = 1;

  -- Funds: keep ours, add any the old Sheet had that we don't.
  for r in select * from jsonb_array_elements(coalesce(p->'funds', '[]')) loop
    insert into public.pf_funds (slug, name, kind, carry_over, color, icon, sort, monthly_budget_cents)
    values (lower(r->>'slug'), r->>'name', coalesce(r->>'kind', 'spending'), coalesce((r->>'carry_over')::boolean, false),
            r->>'color', r->>'icon', coalesce((r->>'sort')::int, 50), coalesce((r->>'monthly_budget_cents')::int, 0))
    on conflict (slug) do update set monthly_budget_cents = greatest(public.pf_funds.monthly_budget_cents, excluded.monthly_budget_cents);
  end loop;

  -- Monthly fund budgets that were set in the old app.
  for r in select * from jsonb_array_elements(coalesce(p->'budgets', '[]')) loop
    select id into f from public.pf_funds where slug = lower(r->>'fund');
    if f is null or (r->>'month')::date < start then continue; end if;
    insert into public.pf_budget_months (month, fund_id, budget_cents)
    values (date_trunc('month', (r->>'month')::date)::date, f, greatest((r->>'budget_cents')::int, 0))
    on conflict (month, fund_id) do nothing;
  end loop;

  -- Purchases and deposits from the budget start date on.
  for r in select * from jsonb_array_elements(coalesce(p->'transactions', '[]')) loop
    if (r->>'date')::date < start then continue; end if;
    if exists (select 1 from public.pf_transactions where import_key = r->>'key') then n_tx_skip := n_tx_skip + 1; continue; end if;
    f := null; c := null; acct := null;
    select id into f from public.pf_funds where slug = lower(r->>'fund');
    if f is not null and nullif(trim(r->>'category'), '') is not null then
      select id into c from public.pf_categories where fund_id = f and lower(name) = lower(trim(r->>'category'));
      if c is null then
        insert into public.pf_categories (fund_id, name) values (f, trim(r->>'category')) returning id into c;
        n_cat := n_cat + 1;
      end if;
    end if;
    select id into acct from public.pf_accounts where lower(name) = lower(r->>'account');
    insert into public.pf_transactions (account_id, tx_date, post_date, amount_cents, description, memo, fund_id, category_id, source, import_key, note, confirmed_by_statement)
    values (acct, (r->>'date')::date, nullif(r->>'post_date', '')::date, (r->>'amount_cents')::int, coalesce(r->>'description', ''),
            nullif(r->>'memo', ''), f, c, 'csv', r->>'key', nullif(r->>'note', ''), true);
    n_tx := n_tx + 1;
  end loop;

  -- Teach the guesser: each store goes where it went most often.
  insert into public.pf_rules (payee_key, fund_id, category_id, hits)
  select distinct on (payee_key) payee_key, fund_id, category_id, n from (
    select payee_key, fund_id, category_id, count(*)::int n from public.pf_transactions
     where status = 'sorted' and payee_key <> '' and split_of is null group by 1, 2, 3
  ) x order by payee_key, n desc
  on conflict (payee_key) do nothing;

  -- Partners (all of them, not just 2026).
  for r in select * from jsonb_array_elements(coalesce(p->'partners', '[]')) loop
    insert into public.pf_partners (legacy_id, first_name, last_name, is_org, email, phone, address, preferred_contact, stage,
      prays, gives_monthly, gives_occasionally, in_signal, in_email_list, birthday, anniversary, last_contact_on, notes, tags, bank_match, details)
    values (r->>'legacy_id', coalesce(r->>'first_name', ''), coalesce(r->>'last_name', ''), coalesce((r->>'is_org')::boolean, false),
      nullif(r->>'email', ''), nullif(r->>'phone', ''), nullif(r->>'address', ''), nullif(r->>'preferred_contact', ''), nullif(r->>'stage', ''),
      coalesce((r->>'prays')::boolean, false), coalesce((r->>'gives_monthly')::boolean, false), coalesce((r->>'gives_occasionally')::boolean, false),
      coalesce((r->>'in_signal')::boolean, false), coalesce((r->>'in_email_list')::boolean, false),
      nullif(r->>'birthday', '')::date, nullif(r->>'anniversary', '')::date, nullif(r->>'last_contact_on', '')::date,
      nullif(r->>'notes', ''), coalesce(array(select jsonb_array_elements_text(r->'tags')), '{}'), nullif(r->>'bank_match', ''),
      coalesce(r->'details', '{}'))
    on conflict (legacy_id) do nothing;
    if found then n_partners := n_partners + 1; end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p->'pledges', '[]')) loop
    select id into pid from public.pf_partners where legacy_id = r->>'partner';
    if pid is null then continue; end if;
    insert into public.pf_pledges (legacy_id, partner_id, amount_cents, start_date, end_date, method, notes)
    values (r->>'legacy_id', pid, (r->>'amount_cents')::int, nullif(r->>'start_date', '')::date, nullif(r->>'end_date', '')::date,
            nullif(r->>'method', ''), nullif(r->>'notes', ''))
    on conflict (legacy_id) do nothing;
    if found then n_pledges := n_pledges + 1; end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p->'gifts', '[]')) loop
    if (r->>'date')::date < start then continue; end if;
    pid := null;
    select id into pid from public.pf_partners where legacy_id = r->>'partner';
    insert into public.pf_gifts (import_key, partner_id, donor_name, gift_date, amount_cents, kind, method, source, notes)
    values (r->>'key', pid, nullif(r->>'donor_name', ''), (r->>'date')::date, (r->>'amount_cents')::int,
            coalesce(nullif(r->>'kind', ''), 'one_time'), nullif(r->>'method', ''), nullif(r->>'source', ''), nullif(r->>'notes', ''))
    on conflict (import_key) do nothing;
    if found then n_gifts := n_gifts + 1; end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p->'notes', '[]')) loop
    select id into pid from public.pf_partners where legacy_id = r->>'partner';
    if pid is null or nullif(trim(r->>'note'), '') is null then continue; end if;
    insert into public.pf_partner_notes (legacy_id, partner_id, noted_on, kind, note)
    values (r->>'legacy_id', pid, coalesce(nullif(r->>'date', '')::date, public.today_mt()), coalesce(nullif(r->>'kind', ''), 'note'), r->>'note')
    on conflict (legacy_id) do nothing;
    if found then n_notes := n_notes + 1; end if;
  end loop;

  return jsonb_build_object('transactions', n_tx, 'already_here', n_tx_skip, 'new_categories', n_cat,
    'partners', n_partners, 'pledges', n_pledges, 'gifts', n_gifts, 'notes', n_notes);
end $$;
revoke all on function public.pf_import_home_base(jsonb) from public, anon;
grant execute on function public.pf_import_home_base(jsonb) to authenticated;
