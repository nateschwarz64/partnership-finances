-- Bring in AIMS's all-time giving list (Received On, Status, Amount, Fund, Donor, Recurring Payment).
-- It has no paydays or totals, only gifts. A gift already here (from a statement, typed in, or the old app)
-- is marked as found in the list instead of added twice; bringing the same list in again adds nothing.
alter table public.pf_gifts add column history_key text unique;

create or replace function public.pf_import_aims_history(gifts jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  g jsonb; pid uuid; added int := 0; skipped int := 0; created int := 0; matched int := 0;
  d date; nm text; old uuid; made jsonb := '{}'; amt int;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  for g in select * from jsonb_array_elements(coalesce(gifts, '[]'::jsonb)) loop
    if exists (select 1 from pf_gifts where history_key = g->>'key') then skipped := skipped + 1; continue; end if;
    d := (g->>'date')::date;
    amt := (g->>'amount_cents')::int;
    nm := trim(coalesce(g->>'first', '') || ' ' || coalesce(g->>'last', ''));
    pid := nullif(nullif(g->>'partner_id', ''), 'none')::uuid;
    if pid is null and not coalesce((g->>'new_partner')::boolean, false) and g->>'partner_id' is distinct from 'none' then
      select p.id into pid from pf_partners p
       where p.archived_at is null and (lower(trim(p.first_name || ' ' || p.last_name)) = lower(nm)
             or lower(nm) = any (select lower(a) from unnest(p.aliases) a))
       order by (lower(trim(p.first_name || ' ' || p.last_name)) = lower(nm)) desc
       limit 1;
    end if;
    if pid is null and coalesce((g->>'new_partner')::boolean, false) then
      pid := nullif(made->>lower(nm), '')::uuid;   -- made a moment ago for an earlier gift from the same name
      if pid is null then
        insert into pf_partners (first_name, last_name, gives_occasionally) values (coalesce(g->>'first', ''), coalesce(g->>'last', ''), true) returning id into pid;
        created := created + 1;
        made := made || jsonb_build_object(lower(nm), pid);
      end if;
    end if;
    if pid is not null then
      -- picked by hand under another name: remember it for next time
      update pf_partners set aliases = aliases || nm
       where id = pid and nm <> '' and lower(trim(first_name || ' ' || last_name)) <> lower(nm)
         and not lower(nm) = any (select lower(a) from unnest(aliases) a);
    end if;
    -- Already here? The closest one within a week, same amount, same person, not already found in this list.
    select x.id into old from pf_gifts x
     where x.history_key is null and x.amount_cents = amt and abs(x.gift_date - d) <= 7
       and (x.partner_id = pid or (x.partner_id is null and lower(coalesce(x.donor_name, '')) = lower(nm)))
     order by abs(x.gift_date - d), x.created_at limit 1;
    if old is not null then
      update pf_gifts set history_key = g->>'key', partner_id = coalesce(partner_id, pid) where id = old;
      matched := matched + 1;
      continue;
    end if;
    insert into pf_gifts (partner_id, donor_name, gift_date, amount_cents, kind, source, notes, import_key, history_key, thanked_at)
    values (pid, nm, d, amt,
            case when coalesce((g->>'recurring')::boolean, false)
                   or (pid is not null and exists (select 1 from pf_pledges pl where pl.partner_id = pid
                         and (pl.start_date is null or pl.start_date <= d) and (pl.end_date is null or pl.end_date >= d)))
                 then 'monthly' else 'one_time' end,
            'AIMS', nullif(g->>'memo', ''), g->>'key', g->>'key', case when d < public.today_mt() - 30 then now() end);
    added := added + 1;
  end loop;
  return jsonb_build_object('added', added, 'skipped', skipped, 'created', created, 'matched', matched, 'new_partners', made);
end $$;
grant execute on function public.pf_import_aims_history(jsonb) to authenticated;
