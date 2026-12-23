-- Springs Church gifts. The church collects gifts from its own givers, sends Janessa a PDF of who gave that month, and
-- passes the money on to AIMS, where it shows as one line. Each giver on the PDF becomes a gift of their own, and the
-- church's line on the AIMS statement is tied to that report and left out, so nothing counts twice.
create table public.pf_church_reports (
  id uuid primary key default gen_random_uuid(),
  month date not null unique check (extract(day from month) = 1),
  total_cents int not null,                   -- the total printed at the bottom of the PDF
  by_hand boolean not null default false,     -- someone picked (or turned down) the church's payment, so don't guess again
  imported_at timestamptz not null default now()
);
alter table public.pf_church_reports enable row level security;
create policy member_all on public.pf_church_reports for all to authenticated using (public.is_member()) with check (public.is_member());
revoke all on public.pf_church_reports from anon;
grant select, insert, update, delete on public.pf_church_reports to authenticated;
create trigger pf_remember_removed before delete on public.pf_church_reports for each row execute function public.pf_remember_removed();

alter table public.pf_gifts
  add column church_report_id uuid references public.pf_church_reports(id) on delete cascade,   -- this person's gift is on that report
  add column church_key text unique,                                                            -- their line on it, so bringing it in again finds it
  add column pays_report_id uuid references public.pf_church_reports(id) on delete set null;    -- this is the church passing that report's money on: never counted
create index pf_gifts_church_report on public.pf_gifts (church_report_id) where church_report_id is not null;
create index pf_gifts_pays_report on public.pf_gifts (pays_report_id) where pays_report_id is not null;

-- Find the church's payment for each report on the AIMS statements: the same total, from something that looks like the
-- church (or was picked as the church's payment before). Anything less certain is left for a person to pick.
create or replace function public.pf_match_church() returns int
language plpgsql security invoker set search_path = public, pg_temp as $$
declare r record; n int := 0;
begin
  for r in select c.id, c.month, c.total_cents from pf_church_reports c
            where not c.by_hand and not exists (select 1 from pf_gifts g where g.pays_report_id = c.id) order by c.month loop
    update pf_gifts set pays_report_id = r.id where id = (
      select g.id from pf_gifts g left join pf_partners p on p.id = g.partner_id
       where g.statement_id is not null and g.church_report_id is null and g.pays_report_id is null
         and coalesce(g.import_key, '') not like 'from-aims:%'
         and g.amount_cents = r.total_cents and g.gift_date >= r.month and g.gift_date < r.month + interval '1 month 75 days'
         and (concat_ws(' ', g.donor_name, g.notes, p.first_name, p.last_name) ~* '\m(springs|church)\M'
              or exists (select 1 from pf_gifts o where o.pays_report_id is not null and lower(o.donor_name) = lower(g.donor_name)))
       order by g.gift_date limit 1);
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke execute on function public.pf_match_church() from public, anon;
grant execute on function public.pf_match_church() to authenticated;

-- One month's PDF. Bringing the same month in again makes it match the newer PDF: amounts are corrected, and anyone
-- no longer on it is taken out (and can be put back from More > Removed items).
create or replace function public.pf_import_church(report jsonb, gifts jsonb) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  mon date := date_trunc('month', (report->>'month')::date)::date; total int := (report->>'total_cents')::int;
  given date := least((mon + interval '1 month - 1 day')::date, today_mt());   -- the PDF has no days, only the month
  rid uuid; g record; pid uuid; old pf_gifts; k text; keys text[] := '{}'; made jsonb := '{}';
  added int := 0; changed int := 0; same int := 0; matched int := 0; created int := 0; removed int := 0; n int;
begin
  if not is_member() then raise exception 'Not allowed'; end if;
  if mon is null then raise exception 'Pick the month this PDF is for'; end if;
  if mon > today_mt() then raise exception 'That month hasn''t started yet'; end if;
  if total is null or jsonb_array_length(coalesce(gifts, '[]')) = 0 then raise exception 'There are no gifts to save'; end if;
  perform pg_advisory_xact_lock(hashtext('pf_import_church'));
  insert into pf_church_reports (month, total_cents) values (mon, total)
    on conflict (month) do update set total_cents = excluded.total_cents, imported_at = now() returning id into rid;

  for g in
    select x.*, row_number() over (partition by lower(x.nm) order by x.ord) as nth from (
      select trim(coalesce(e->>'first', '') || ' ' || coalesce(e->>'last', '')) as nm, coalesce(trim(e->>'first'), '') as first, coalesce(trim(e->>'last'), '') as last,
             (e->>'amount_cents')::int as amt, nullif(trim(e->>'email'), '') as email, nullif(trim(e->>'phone'), '') as phone, nullif(trim(e->>'address'), '') as address,
             nullif(e->>'partner_id', '')::uuid as partner, coalesce((e->>'new_partner')::boolean, false) as is_new, ord
        from jsonb_array_elements(gifts) with ordinality as t(e, ord)) x
     order by x.ord
  loop
    if g.nm = '' or g.amt is null then raise exception 'One of the gifts has no name or amount'; end if;
    k := 'springs:' || to_char(mon, 'YYYY-MM') || ':' || lower(g.nm) || '#' || g.nth;
    keys := keys || k;
    pid := g.partner;
    if pid is null and g.is_new then pid := (made->>lower(g.nm))::uuid; end if;       -- made a moment ago for the same name
    if pid is null and g.is_new then
      insert into pf_partners (first_name, last_name, gives_occasionally) values (g.first, g.last, true) returning id into pid;
      created := created + 1; made := made || jsonb_build_object(lower(g.nm), pid);
    end if;
    if pid is not null then
      -- Picked by hand under another name (Josh for Joshua): remember it. Fill in only what's blank.
      update pf_partners p set
        aliases = case when lower(trim(p.first_name || ' ' || p.last_name)) = lower(g.nm) or lower(g.nm) = any (select lower(a) from unnest(p.aliases) a) then p.aliases else p.aliases || g.nm end,
        email = coalesce(p.email, g.email), phone = coalesce(p.phone, g.phone), address = coalesce(p.address, g.address)
       where p.id = pid;
    end if;

    select * into old from pf_gifts x where x.church_key = k;
    if found then
      if old.amount_cents = g.amt and old.partner_id is not distinct from pid then same := same + 1;
      else update pf_gifts set amount_cents = g.amt, partner_id = pid where id = old.id; changed := changed + 1; end if;
      continue;
    end if;
    -- Typed in by hand already, that month or when the PDF came? Tie it to the report instead of adding it twice.
    select * into old from pf_gifts x
     where x.church_report_id is null and x.pays_report_id is null and x.statement_id is null and x.amount_cents = g.amt
       and x.gift_date between mon and (mon + interval '1 month 15 days')::date
       and (x.partner_id = pid or (x.partner_id is null and lower(coalesce(x.donor_name, '')) = lower(g.nm)))
     order by (x.gift_date < mon + interval '1 month') desc, abs(x.gift_date - given), x.id limit 1;
    if found then
      update pf_gifts set church_report_id = rid, church_key = k, partner_id = coalesce(partner_id, pid) where id = old.id;
      matched := matched + 1;
      continue;
    end if;
    insert into pf_gifts (partner_id, donor_name, gift_date, amount_cents, kind, source, import_key, church_key, church_report_id, thanked_at)
    values (pid, g.nm, given, g.amt,
            case when exists (select 1 from pf_pledges l where l.partner_id = pid and l.amount_cents > 0
                   and (l.start_date is null or l.start_date <= given) and (l.end_date is null or l.end_date >= mon)) then 'monthly' else 'one_time' end,
            'Springs Church', k, k, rid, case when given < today_mt() - 30 or g.amt <= 0 then now() end);
    added := added + 1;
  end loop;

  -- No longer on the PDF. A gift that was typed in stays, it just isn't tied to the report any more.
  update pf_gifts set church_report_id = null, church_key = null where church_report_id = rid and church_key <> all (keys) and import_key is distinct from church_key;
  delete from pf_gifts where church_report_id = rid and church_key <> all (keys);
  get diagnostics removed = row_count;

  -- The total changed: a payment found by its old total may not be the right one.
  update pf_gifts set pays_report_id = null where pays_report_id = rid and amount_cents <> total and not (select by_hand from pf_church_reports where id = rid);
  n := pf_match_church();
  return jsonb_build_object('id', rid, 'added', added, 'changed', changed, 'same', same, 'matched', matched, 'created', created, 'removed', removed, 'new_partners', made,
                            'paid', exists (select 1 from pf_gifts where pays_report_id = rid));
end $$;
revoke execute on function public.pf_import_church(jsonb, jsonb) from public, anon;
grant execute on function public.pf_import_church(jsonb, jsonb) to authenticated;

-- "This is the church's payment", picked by hand. More than one line when the church sent it in parts; none for "it isn't here".
create or replace function public.pf_church_payment(p_report uuid, p_gifts uuid[]) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if not is_member() then raise exception 'Not allowed'; end if;
  if exists (select 1 from pf_gifts where id = any (p_gifts) and (statement_id is null or church_report_id is not null or import_key like 'from-aims:%')) then
    raise exception 'Pick a line from an AIMS statement';
  end if;
  update pf_church_reports set by_hand = true where id = p_report;
  if not found then raise exception 'That report is gone'; end if;
  update pf_gifts set pays_report_id = null where pays_report_id = p_report and not id = any (p_gifts);
  update pf_gifts set pays_report_id = p_report where id = any (p_gifts);
end $$;
revoke execute on function public.pf_church_payment(uuid, uuid[]) from public, anon;
grant execute on function public.pf_church_payment(uuid, uuid[]) to authenticated;

-- Take a whole report out (the wrong PDF, or the wrong month). Gifts typed in by hand stay, and the church's payment counts as a gift again.
create or replace function public.pf_remove_church(p_report uuid) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if not is_member() then raise exception 'Not allowed'; end if;
  update pf_gifts set church_report_id = null, church_key = null where church_report_id = p_report and import_key is distinct from church_key;
  delete from pf_church_reports where id = p_report;
end $$;
revoke execute on function public.pf_remove_church(uuid) from public, anon;
grant execute on function public.pf_remove_church(uuid) to authenticated;

-- ---------- AIMS statements ----------
-- Same as before (0138), except that it never mistakes someone's church gift for one that came through AIMS,
-- and it looks for the church's payment at the end.
create or replace function public.pf_import_aims(statement jsonb, gifts jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  sid uuid; g jsonb; pid uuid; added int := 0; skipped int := 0; created int := 0; matched int := 0; acct int;
  d date; nm text; old uuid; made jsonb := '{}'; church int;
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
    if exists (select 1 from pf_gifts where import_key = g->>'key' or aims_key = g->>'key') then skipped := skipped + 1; continue; end if;
    d := (g->>'date')::date;
    nm := trim(coalesce(g->>'first', '') || ' ' || coalesce(g->>'last', ''));
    pid := nullif(g->>'partner_id', '')::uuid;
    if pid is null and not coalesce((g->>'new_partner')::boolean, false) then
      select p.id into pid from pf_partners p
       where p.archived_at is null and (lower(trim(p.first_name || ' ' || p.last_name)) = lower(nm)
             or lower(nm) = any (select lower(a) from unnest(p.aliases) a))
       order by (lower(trim(p.first_name || ' ' || p.last_name)) = lower(nm)) desc
       limit 1;
    end if;
    if pid is null and coalesce((g->>'new_partner')::boolean, false) then
      -- made a moment ago for an earlier gift from the same name
      pid := nullif(made->>lower(nm), '')::uuid;
    end if;
    if pid is null and coalesce((g->>'new_partner')::boolean, false) then
      insert into pf_partners (first_name, last_name, gives_occasionally) values (coalesce(g->>'first', ''), coalesce(g->>'last', ''), true) returning id into pid;
      created := created + 1;
      made := made || jsonb_build_object(lower(nm), pid);
    end if;
    if pid is not null then
      -- picked by hand under another name (Josh for Joshua): remember it for next time
      update pf_partners set aliases = aliases || nm
       where id = pid and nm <> '' and lower(trim(first_name || ' ' || last_name)) <> lower(nm)
         and not lower(nm) = any (select lower(a) from unnest(aliases) a);
      update pf_partners set
        email = coalesce(email, nullif(g->>'email', '')),
        phone = coalesce(phone, nullif(g->>'phone', '')),
        address = coalesce(address, nullif(g->>'address', ''))
       where id = pid;
    end if;
    -- Already here from before (typed in, or the old app)? Link it to this statement instead of adding it twice.
    select x.id into old from pf_gifts x
     where x.statement_id is null and x.church_report_id is null and x.amount_cents = (g->>'amount_cents')::int and abs(x.gift_date - d) <= 7
       and (x.partner_id = pid or (x.partner_id is null and lower(coalesce(x.donor_name, '')) = lower(nm)))
     order by abs(x.gift_date - d) limit 1;
    if old is not null then
      update pf_gifts set statement_id = sid, aims_key = g->>'key', partner_id = coalesce(partner_id, pid) where id = old;
      matched := matched + 1;
      continue;
    end if;
    insert into pf_gifts (partner_id, donor_name, gift_date, amount_cents, kind, source, notes, import_key, statement_id, thanked_at)
    values (pid, nm, d, (g->>'amount_cents')::int,
            case when pid is not null and exists (select 1 from pf_pledges pl where pl.partner_id = pid
                   and (pl.start_date is null or pl.start_date <= d) and (pl.end_date is null or pl.end_date >= d)) then 'monthly' else 'one_time' end,
            'AIMS', nullif(g->>'memo', ''), g->>'key', sid, case when d < public.today_mt() - 30 then now() end);
    added := added + 1;
  end loop;

  -- AIMS's own support ("From AIMS") is a gift from AIMS, wherever it sits on the statement.
  perform public.pf_from_aims_gift(sid);

  -- One of these lines may be the church passing on gifts that are already here one by one.
  church := public.pf_match_church();

  if (statement->>'reserve_balance_cents') is not null then
    update pf_accounts set balance_cents = (statement->>'reserve_balance_cents')::int, balance_on = (statement->>'pay_date')::date
     where id = (select id from pf_accounts where archived_at is null and name ilike '%aims%' order by sort limit 1)
       and (balance_on is null or balance_on <= (statement->>'pay_date')::date);
    get diagnostics acct = row_count;
  end if;
  return jsonb_build_object('added', added, 'skipped', skipped, 'created', created, 'matched', matched, 'new_partners', made, 'account_updated', coalesce(acct, 0) > 0, 'church', church);
end $$;

-- ---------- the church's payment isn't a gift to thank for, or a person to reach ----------
-- Same as before (0161), leaving those lines, and the church, out.
create or replace function public.pf_reach_list()
returns table (hid uuid, partner_id uuid, name text, monthly boolean, last_on date, every_days int)
language sql stable security invoker set search_path = public, pg_temp as $$
  with p as (
    select x.*, coalesce(x.household_id, x.id) as h,
           exists (select 1 from pf_pledges l where l.partner_id = x.id and l.amount_cents > 0
                     and (l.start_date is null or l.start_date <= today_mt()) and (l.end_date is null or l.end_date >= today_mt())) as pledged
      from pf_partners x where x.archived_at is null and upper(trim(x.first_name || ' ' || x.last_name)) <> 'AIMS'
       -- the church itself, unless someone chose to keep in touch with it
       and (x.weekly is not distinct from 'in' or not exists (select 1 from pf_gifts o where o.partner_id = x.id and o.pays_report_id is not null))
  ), h as (
    select p.h, bool_or(p.pledged) as monthly, max(p.last_contact_on) as last_on, count(*) as people,
           (array_agg(p.id order by (p.phone is null), (p.email is null), p.pledged desc, p.created_at, p.id))[1] as reach
      from p group by p.h
    having not coalesce(bool_or(p.weekly = 'out'), false)
       and (bool_or(p.pledged) or coalesce(bool_or(p.weekly = 'in'), false)
            or exists (select 1 from pf_gifts g where g.partner_id = any (array_agg(p.id)) and g.gift_date > today_mt() - 365 and g.pays_report_id is null))
  )
  select h.h, h.reach,
         case when h.people > 1 then regexp_replace(k.name, '^The ', 'the ') else coalesce(nullif(trim(r.first_name || ' ' || r.last_name), ''), 'someone') end,
         h.monthly, h.last_on, case when h.monthly then 42 else 91 end
    from h join pf_partners r on r.id = h.reach left join pf_households k on k.id = h.h
$$;
create or replace function public.pf_gifts_to_thank() returns setof public.pf_gifts
language sql stable security invoker set search_path = public, pg_temp as $$
  select g.* from pf_gifts g where g.thanked_at is null and g.pays_report_id is null
     and (g.kind = 'one_time' or not exists (select 1 from pf_gifts o where o.partner_id is not distinct from g.partner_id and o.kind = 'monthly' and o.gift_date < g.gift_date))
   order by g.gift_date desc, g.id
$$;

-- Monthly givers whose gift for the latest finished month didn't come. Only for months we can see in full: both AIMS
-- statements are in and, for people who give through the church, that month's PDF is too.
create or replace function public.pf_missed_gift()
returns table (hid uuid, last_gift date)
language sql stable security invoker set search_path = public, pg_temp as $$
  with done as (
    select d::date as first, exists (select 1 from pf_church_reports c where c.month = d::date) as church
      from generate_series(date_trunc('month', today_mt()) - interval '3 months', date_trunc('month', today_mt()) - interval '1 month', interval '1 month') d
     where exists (select 1 from pf_support_statements s where s.pay_date - (d + interval '1 month' - interval '1 day')::date between -5 and 1)
       and exists (select 1 from pf_support_statements s where s.pay_date - (d + interval '1 month 14 days')::date between -5 and 1)
  ), m as (
    select 'aims' as via, max(first) as first from done union all select 'church', max(first) from done where church
  ), g as (
    select r.hid, x.gift_date, case when x.church_report_id is not null then 'church' when x.statement_id is not null then 'aims' end as via
      from pf_reach_list() r join pf_partners p on coalesce(p.household_id, p.id) = r.hid join pf_gifts x on x.partner_id = p.id where r.monthly and x.pays_report_id is null
  ), l as (
    select g.hid, max(g.gift_date) as last_on, (array_agg(g.via order by g.gift_date desc))[1] as via from g group by g.hid
  )
  select l.hid, l.last_on from l join m on m.via = l.via
   where l.last_on < m.first - case l.via when 'aims' then 3 else 0 end   -- an AIMS gift a few days early still counts; the church's PDF says which month
     and (select count(distinct date_trunc('month', g.gift_date)) from g where g.hid = l.hid and g.via = l.via and g.gift_date > m.first - 190) >= 2
     and exists (select 1 from pf_pledges d join pf_partners p on p.id = d.partner_id where coalesce(p.household_id, p.id) = l.hid
                   and d.amount_cents > 0 and coalesce(d.start_date, m.first) <= m.first and (d.end_date is null or d.end_date >= today_mt()))
$$;
