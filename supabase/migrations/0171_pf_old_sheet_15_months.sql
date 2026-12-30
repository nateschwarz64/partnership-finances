-- Nate (Dec 29 2026): a monthly commitment on the 2017–2018 ACTS sheet ran for 15 months. So a monthly row is 15 gifts,
-- on the 1st of each month from Jan 2017 to Mar 2018; a one-time row stays one gift on Jan 1, 2017.
-- A monthly row already brought in as one gift becomes the first of its 15, so nothing is counted twice.
create or replace function public.pf_import_old_sheet(gifts jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare g jsonb; pid uuid; added int := 0; skipped int := 0; created int := 0; nm text; made jsonb := '{}';
  monthly boolean; k text; m int; d date; had uuid;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  for g in select * from jsonb_array_elements(coalesce(gifts, '[]'::jsonb)) loop
    monthly := coalesce((g->>'monthly')::boolean, false);
    nm := trim(coalesce(g->>'first', '') || ' ' || coalesce(g->>'last', ''));
    -- Brought in before as one gift: that gift is month 1, and keeps its contact.
    select id, partner_id into had, pid from pf_gifts where import_key = g->>'key';
    if had is not null and not monthly then skipped := skipped + 1; continue; end if;
    if had is not null then
      update pf_gifts set import_key = g->>'key' || ':m01', kind = 'monthly',
             notes = replace(coalesce(notes, ''), '(no date on it)', '(no dates on it; 15 months assumed)')
       where id = had;
    elsif exists (select 1 from pf_gifts where import_key = g->>'key' || ':m01') then
      select partner_id into pid from pf_gifts where import_key = g->>'key' || ':m01';
    else
      pid := nullif(nullif(g->>'partner_id', ''), 'none')::uuid;
      if pid is null and coalesce((g->>'new_partner')::boolean, false) then
        pid := nullif(made->>lower(nm), '')::uuid;
        if pid is null then
          insert into pf_partners (first_name, last_name, gives_occasionally) values (coalesce(g->>'first', ''), coalesce(g->>'last', ''), true) returning id into pid;
          created := created + 1;
          made := made || jsonb_build_object(lower(nm), pid);
        end if;
      end if;
      if pid is not null then
        update pf_partners set aliases = aliases || nm
         where id = pid and nm <> '' and lower(trim(first_name || ' ' || last_name)) <> lower(nm)
           and not lower(nm) = any (select lower(a) from unnest(aliases) a);
      end if;
    end if;
    for m in 1 .. case when monthly then 15 else 1 end loop
      k := case when monthly then g->>'key' || ':m' || lpad(m::text, 2, '0') else g->>'key' end;
      if exists (select 1 from pf_gifts where import_key = k) then skipped := skipped + 1; continue; end if;
      d := (date '2017-01-01' + make_interval(months => m - 1))::date;
      insert into pf_gifts (partner_id, donor_name, gift_date, amount_cents, kind, source, notes, import_key, thanked_at)
      values (pid, nm, d, (g->>'amount_cents')::int, case when monthly then 'monthly' else 'one_time' end,
              coalesce(nullif(g->>'source', ''), 'ACTS'),
              nullif(case when monthly then replace(coalesce(g->>'memo', ''), '(no date on it)', '(no dates on it; 15 months assumed)') else g->>'memo' end, ''),
              k, now());
      added := added + 1;
    end loop;
  end loop;
  return jsonb_build_object('added', added, 'skipped', skipped, 'created', created, 'new_partners', made);
end $$;
grant execute on function public.pf_import_old_sheet(jsonb) to authenticated;
