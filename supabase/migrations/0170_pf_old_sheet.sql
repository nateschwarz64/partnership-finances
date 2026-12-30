-- One-time: bring in the 2017–2018 giving sheet from Nate's time with ACTS (source ACTS, or the sheet's own "not through ACTS"). It has no dates, so each gift is dated Jan 1, 2017 (Nate's choice, Dec 29 2026)
-- and says so in its note. Rows are matched to contacts; bringing the same sheet in again adds nothing.
create or replace function public.pf_import_old_sheet(gifts jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare g jsonb; pid uuid; added int := 0; skipped int := 0; created int := 0; nm text; made jsonb := '{}';
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  for g in select * from jsonb_array_elements(coalesce(gifts, '[]'::jsonb)) loop
    if exists (select 1 from pf_gifts where import_key = g->>'key') then skipped := skipped + 1; continue; end if;
    nm := trim(coalesce(g->>'first', '') || ' ' || coalesce(g->>'last', ''));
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
    insert into pf_gifts (partner_id, donor_name, gift_date, amount_cents, kind, source, notes, import_key, thanked_at)
    values (pid, nm, date '2017-01-01', (g->>'amount_cents')::int,
            case when coalesce((g->>'monthly')::boolean, false) then 'monthly' else 'one_time' end,
            coalesce(nullif(g->>'source', ''), 'ACTS'), nullif(g->>'memo', ''), g->>'key', now());
    added := added + 1;
  end loop;
  return jsonb_build_object('added', added, 'skipped', skipped, 'created', created, 'new_partners', made);
end $$;
grant execute on function public.pf_import_old_sheet(jsonb) to authenticated;
