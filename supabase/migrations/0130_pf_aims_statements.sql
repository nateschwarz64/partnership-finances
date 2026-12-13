-- The goal's extra is two things: payroll taxes, and the AIMS fee (10% of donations).
alter table public.pf_settings drop column support_extra_pct;
alter table public.pf_settings
  add column support_tax_pct numeric not null default 0 check (support_tax_pct >= 0 and support_tax_pct < 100),
  add column support_fee_pct numeric not null default 10 check (support_fee_pct >= 0 and support_fee_pct < 100);

-- One AIMS payroll statement (twice a month): donations in, fee, reserves, pay out.
create table public.pf_support_statements (
  id uuid primary key default gen_random_uuid(),
  pay_date date not null unique,
  gross_cents int not null default 0,
  fee_cents int not null default 0,
  to_reserves_cents int not null default 0,
  from_reserves_cents int not null default 0,
  from_aims_cents int not null default 0,
  net_pay_cents int not null default 0,
  reserve_start_cents int,
  reserve_balance_cents int,
  created_at timestamptz not null default now()
);
alter table public.pf_support_statements enable row level security;
create policy member_all on public.pf_support_statements for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.pf_support_statements to authenticated;

alter table public.pf_gifts add column statement_id uuid references public.pf_support_statements(id) on delete set null;

-- Import one statement. gifts: [{key, date, amount_cents, first, last, email, phone, address, memo, partner_id?, new_partner?}]
-- Donors are matched to partners by the id the app picked, else by name; new_partner creates one.
-- Monthly or one-time comes from the partner's pledge on that date. Contact details only fill blanks.
-- The AIMS account balance becomes the new reserve balance.
create or replace function public.pf_import_aims(statement jsonb, gifts jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  sid uuid; g jsonb; pid uuid; added int := 0; skipped int := 0; created int := 0; acct int;
  d date; nm text;
begin
  insert into pf_support_statements (pay_date, gross_cents, fee_cents, to_reserves_cents, from_reserves_cents, from_aims_cents, net_pay_cents, reserve_start_cents, reserve_balance_cents)
  values ((statement->>'pay_date')::date, coalesce((statement->>'gross_cents')::int, 0), coalesce((statement->>'fee_cents')::int, 0),
          coalesce((statement->>'to_reserves_cents')::int, 0), coalesce((statement->>'from_reserves_cents')::int, 0),
          coalesce((statement->>'from_aims_cents')::int, 0), coalesce((statement->>'net_pay_cents')::int, 0),
          (statement->>'reserve_start_cents')::int, (statement->>'reserve_balance_cents')::int)
  on conflict (pay_date) do update set gross_cents = excluded.gross_cents, fee_cents = excluded.fee_cents,
    to_reserves_cents = excluded.to_reserves_cents, from_reserves_cents = excluded.from_reserves_cents,
    from_aims_cents = excluded.from_aims_cents, net_pay_cents = excluded.net_pay_cents,
    reserve_start_cents = excluded.reserve_start_cents, reserve_balance_cents = excluded.reserve_balance_cents
  returning id into sid;

  for g in select * from jsonb_array_elements(coalesce(gifts, '[]'::jsonb)) loop
    if exists (select 1 from pf_gifts where import_key = g->>'key') then skipped := skipped + 1; continue; end if;
    d := (g->>'date')::date;
    nm := trim(coalesce(g->>'first', '') || ' ' || coalesce(g->>'last', ''));
    pid := nullif(g->>'partner_id', '')::uuid;
    if pid is null and not coalesce((g->>'new_partner')::boolean, false) then
      select p.id into pid from pf_partners p
       where p.archived_at is null and lower(trim(p.first_name || ' ' || p.last_name)) = lower(nm)
       limit 1;
    end if;
    if pid is null and coalesce((g->>'new_partner')::boolean, false) then
      insert into pf_partners (first_name, last_name, gives_occasionally) values (coalesce(g->>'first', ''), coalesce(g->>'last', ''), true) returning id into pid;
      created := created + 1;
    end if;
    if pid is not null then
      update pf_partners set
        email = coalesce(email, nullif(g->>'email', '')),
        phone = coalesce(phone, nullif(g->>'phone', '')),
        address = coalesce(address, nullif(g->>'address', ''))
       where id = pid;
    end if;
    insert into pf_gifts (partner_id, donor_name, gift_date, amount_cents, kind, source, notes, import_key, statement_id)
    values (pid, nm, d, (g->>'amount_cents')::int,
            case when pid is not null and exists (select 1 from pf_pledges pl where pl.partner_id = pid
                   and (pl.start_date is null or pl.start_date <= d) and (pl.end_date is null or pl.end_date >= d)) then 'monthly' else 'one_time' end,
            'AIMS', nullif(g->>'memo', ''), g->>'key', sid);
    added := added + 1;
  end loop;

  if (statement->>'reserve_balance_cents') is not null then
    update pf_accounts set balance_cents = (statement->>'reserve_balance_cents')::int, balance_on = (statement->>'pay_date')::date
     where id = (select id from pf_accounts where archived_at is null and name ilike '%aims%' order by sort limit 1)
       and (balance_on is null or balance_on <= (statement->>'pay_date')::date);
    get diagnostics acct = row_count;
  end if;
  return jsonb_build_object('added', added, 'skipped', skipped, 'created', created, 'account_updated', coalesce(acct, 0) > 0);
end $$;
grant execute on function public.pf_import_aims(jsonb, jsonb) to authenticated;
