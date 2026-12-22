-- Undo for removed things (app review, Dec 22). Whatever is taken out in the app is remembered here first, so it can
-- be put back from the toast or from More > Removed items, with everything that went with it. Bank downloads also
-- check it, so a repeat that was removed once doesn't come back with the next file.
create table public.pf_removed (
  batch uuid not null,                       -- everything that went in one tap
  seq int not null,                          -- the order it went in: a purchase before its parts, a war before its stores
  table_name text not null,
  data jsonb not null,                       -- the row exactly as it was
  links jsonb not null default '[]',         -- rows that pointed at it and stayed (a receipt photo, a baby gift)
  removed_by uuid default auth.uid(),
  removed_at timestamptz not null default now(),
  put_back_at timestamptz,
  primary key (batch, seq)
);
create index pf_removed_recent on public.pf_removed (removed_at desc) where put_back_at is null;
create index pf_removed_import_key on public.pf_removed ((data->>'import_key')) where table_name = 'pf_transactions';
alter table public.pf_removed enable row level security;
create policy member_read on public.pf_removed for select to authenticated using (public.is_member());
-- Read only from the app: rows get in through the trigger and out through pf_put_back.
revoke all on public.pf_removed from anon, authenticated;
grant select on public.pf_removed to authenticated;

create or replace function public.pf_remember_removed() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare o jsonb := to_jsonb(old); b text; n int; fk record; ids jsonb; kept jsonb := '[]';
begin
  -- Splitting again, or undoing a split, swaps the parts of a purchase that's still here. Nothing was removed.
  if tg_table_name = 'pf_transactions' and o->>'split_of' is not null
     and exists (select 1 from public.pf_transactions where id = (o->>'split_of')::uuid) then
    return old;
  end if;
  -- One batch for everything in the same tap.
  b := nullif(current_setting('pf.removed_batch', true), '');
  if b is null then
    b := gen_random_uuid()::text; n := 1;
    perform set_config('pf.removed_batch', b, true);
  else
    n := current_setting('pf.removed_seq')::int + 1;
  end if;
  perform set_config('pf.removed_seq', n::text, true);
  -- Rows elsewhere in this app that are about to lose their link to it.
  for fk in select c.conrelid::regclass as t, a.attname as col from pg_constraint c
              join pg_class k on k.oid = c.conrelid join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
             where c.contype = 'f' and c.confrelid = tg_relid and c.confdeltype = 'n' and k.relname like 'pf\_%' loop
    execute format('select jsonb_agg(id) from %s where %I = $1', fk.t, fk.col) into ids using (o->>'id')::uuid;
    if ids is not null then kept := kept || jsonb_build_object('table', (select relname from pg_class where oid = fk.t), 'column', fk.col, 'ids', ids); end if;
  end loop;
  insert into public.pf_removed (batch, seq, table_name, data, links) values (b::uuid, n, tg_table_name, o, kept);
  return old;
end $$;
revoke execute on function public.pf_remember_removed() from public, anon, authenticated;

do $$ declare t text; begin
  -- Receipts aren't here: deleting one deletes the photo itself, and the app asks first.
  foreach t in array array['pf_transactions', 'pf_fund_gifts', 'pf_gift_cards', 'pf_gifts', 'pf_partners', 'pf_pledges', 'pf_partner_notes',
                           'pf_partner_tasks', 'pf_task_rules', 'pf_reminders', 'pf_wars', 'pf_war_contenders', 'pf_utility_bills'] loop
    execute format('create trigger pf_remember_removed before delete on public.%I for each row execute function public.pf_remember_removed()', t);
  end loop;
end $$;

-- Put back everything that went in one tap, and join up the rows that pointed at it.
create or replace function public.pf_put_back(p_batch uuid) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.pf_removed; l jsonb; cols text; n int := 0;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  for r in select * from public.pf_removed where batch = p_batch and put_back_at is null order by seq for update loop
    -- Only the columns it had, so a column added since gets its normal starting value.
    select string_agg(quote_ident(attname), ', ' order by attnum) into cols from pg_attribute
     where attrelid = format('public.%I', r.table_name)::regclass and attnum > 0 and not attisdropped and r.data ? attname;
    begin
      execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1)', r.table_name, cols) using r.data;
    exception
      when unique_violation then raise exception 'There''s already one like that in the app, so it wasn''t put back';
      when foreign_key_violation then raise exception 'It belongs to something that was removed too. Put that back first';
    end;
    for l in select * from jsonb_array_elements(r.links) loop
      execute format('update public.%1$I set %2$I = $1 where %2$I is null and id in (select x::uuid from jsonb_array_elements_text($2) x)', l->>'table', l->>'column')
        using (r.data->>'id')::uuid, l->'ids';
    end loop;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'That was already put back'; end if;
  update public.pf_removed set put_back_at = now() where batch = p_batch and put_back_at is null;
  return n;
end $$;
revoke execute on function public.pf_put_back(uuid) from public, anon;
grant execute on function public.pf_put_back(uuid) to authenticated;

-- ---------- bank downloads leave out what was removed ----------
create or replace function public.pf_import_rows(p_source text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r jsonb; acct uuid; amt int; d date; k text; pk text; existing uuid; lookalike uuid; g record; cf uuid; cc uuid; transfer uuid; is_transfer boolean;
  added int := 0; skipped int := 0; matched int := 0; held int := 0; removed int := 0;
begin
  if coalesce(current_setting('pf.ingest', true), '') <> 'on' and not public.is_member() then raise exception 'Not allowed'; end if;
  if p_source not in ('alert','csv','manual') then raise exception 'Unknown source %', p_source; end if;
  select id into transfer from public.pf_funds where kind = 'transfer' and archived_at is null order by sort limit 1;
  for r in select * from jsonb_array_elements(p_rows) loop
    k := nullif(r->>'key', '');
    if k is not null and exists (select 1 from public.pf_transactions where import_key = k
         or (public.pf_key_core(k) is not null and public.pf_key_core(import_key) = public.pf_key_core(k))) then
      skipped := skipped + 1; continue;
    end if;
    -- Taken out by hand before (a repeat, say): the next download leaves it out too. Putting it back undoes this.
    if k is not null and exists (select 1 from public.pf_removed x where x.table_name = 'pf_transactions' and x.put_back_at is null
         and (x.data->>'import_key' = k or (public.pf_key_core(k) is not null and public.pf_key_core(x.data->>'import_key') = public.pf_key_core(k)))) then
      removed := removed + 1; continue;
    end if;
    select id into acct from public.pf_accounts
     where archived_at is null and (lower(name) = lower(r->>'account')
          or (r->>'account' ~ '^[0-9]{3,4}$' and right(last4, 3) = right(r->>'account', 3))) limit 1;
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
    -- Two identical lines in the same bank download (two coffees on one day) are both real.
    select t.id into lookalike from public.pf_transactions t where t.payee_key = pk and t.amount_cents = amt
       and abs(t.tx_date - d) <= 4 and t.split_of is null
       and not (t.import_key is not null and k is not null
                and regexp_replace(t.import_key, '#\d+$', '') = regexp_replace(k, '#\d+$', ''))
     limit 1;
    is_transfer := public.pf_is_transfer(coalesce(r->>'description', '') || ' ' || coalesce(r->>'memo', ''));
    -- Stores you always sort the same way get sorted for you (and listed so you can glance or undo).
    cf := null; cc := null;
    if lookalike is null and not is_transfer then select x.fund_id, x.category_id into cf, cc from public.pf_confident(pk, amt) x; end if;
    insert into public.pf_transactions
      (account_id, tx_date, post_date, amount_cents, description, memo, source, import_key,
       confirmed_by_statement, fund_id, category_id, guess_fund_id, guess_category_id, status, duplicate_of, auto_sorted)
    values
      (acct, d, (r->>'post_date')::date, amt, coalesce(r->>'description', ''), r->>'memo', p_source, k,
       p_source = 'csv',
       case when is_transfer then transfer else cf end, cc,
       g.fund_id, g.category_id,
       case when lookalike is not null then 'review' else 'to_sort' end, lookalike, cf is not null);
    added := added + 1;
    if lookalike is not null then held := held + 1; end if;
  end loop;
  return jsonb_build_object('added', added, 'skipped', skipped, 'matched', matched, 'held', held, 'removed', removed);
end $$;

-- ---------- the two percents on Partners ----------
-- 0130 added them without opening them to the app, so it couldn't read or change them.
grant select (support_tax_pct, support_fee_pct) on public.pf_settings to authenticated;
grant update (support_tax_pct, support_fee_pct) on public.pf_settings to authenticated;
