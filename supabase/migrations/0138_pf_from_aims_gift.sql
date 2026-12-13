-- "From AIMS" on each statement is AIMS giving: record it as a gift from the AIMS partner
-- (one per statement, kept in step if the statement is brought in again), including statements already here.
create or replace function public.pf_from_aims_gift(stmt uuid) returns void
language plpgsql security invoker set search_path = public as $$
declare s record; aims uuid;
begin
  select * into s from pf_support_statements where id = stmt;
  select id into aims from pf_partners where archived_at is null and lower(trim(first_name || ' ' || last_name)) = 'aims' limit 1;
  if s is null or aims is null then return; end if;
  if coalesce(s.from_aims_cents, 0) > 0 then
    insert into pf_gifts (partner_id, donor_name, gift_date, amount_cents, kind, source, notes, import_key, statement_id, thanked_at)
    values (aims, 'AIMS', s.pay_date, s.from_aims_cents, 'monthly', 'AIMS', 'From AIMS on the statement', 'from-aims:' || s.pay_date, s.id, now())
    on conflict (import_key) do update set amount_cents = excluded.amount_cents, partner_id = excluded.partner_id;
  else
    delete from pf_gifts where import_key = 'from-aims:' || s.pay_date;
  end if;
end $$;
grant execute on function public.pf_from_aims_gift(uuid) to authenticated;

create or replace function public.pf_import_aims(statement jsonb, gifts jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  sid uuid; g jsonb; pid uuid; added int := 0; skipped int := 0; created int := 0; matched int := 0; acct int;
  d date; nm text; old uuid; made jsonb := '{}';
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
     where x.statement_id is null and x.amount_cents = (g->>'amount_cents')::int and abs(x.gift_date - d) <= 7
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

  if (statement->>'reserve_balance_cents') is not null then
    update pf_accounts set balance_cents = (statement->>'reserve_balance_cents')::int, balance_on = (statement->>'pay_date')::date
     where id = (select id from pf_accounts where archived_at is null and name ilike '%aims%' order by sort limit 1)
       and (balance_on is null or balance_on <= (statement->>'pay_date')::date);
    get diagnostics acct = row_count;
  end if;
  return jsonb_build_object('added', added, 'skipped', skipped, 'created', created, 'matched', matched, 'new_partners', made, 'account_updated', coalesce(acct, 0) > 0);
end $$;
grant execute on function public.pf_import_aims(jsonb, jsonb) to authenticated;

select public.pf_from_aims_gift(id) from public.pf_support_statements;
