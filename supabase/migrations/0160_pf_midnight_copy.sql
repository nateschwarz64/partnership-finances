-- Midnight copy (Nate, Dec 22: "maybe just midnight after changes"). A small script on Nate's own Google account asks
-- for everything once a night and saves a file to his Drive when something changed. It proves who it is with a key made
-- in the app (More > Save a copy). The key only reads, only its fingerprint is kept here, and it can be turned off there.
create table public.pf_copy_status (
  id int primary key default 1 check (id = 1),
  key_hash text,                    -- null = turned off
  on_since timestamptz,
  checked_at timestamptz,           -- the last night the script looked
  saved_at timestamptz              -- the last night it saved a new file
);
insert into public.pf_copy_status (id) values (1);
alter table public.pf_copy_status enable row level security;
create policy member_read on public.pf_copy_status for select to authenticated using (public.is_member());
revoke all on public.pf_copy_status from anon, authenticated;
grant select (id, on_since, checked_at, saved_at) on public.pf_copy_status to authenticated;

-- A new key replaces the old one. No key turns the midnight copy off.
create or replace function public.pf_set_copy_key(p_key text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  if p_key is not null and length(p_key) < 32 then raise exception 'Use a longer key'; end if;
  update public.pf_copy_status set key_hash = encode(digest(p_key, 'sha256'), 'hex'),
         on_since = case when p_key is not null then now() end, checked_at = null, saved_at = null where id = 1;
end $$;
revoke all on function public.pf_set_copy_key(text) from public, anon;
grant execute on function public.pf_set_copy_key(text) to authenticated;

create or replace function public.pf_copy_key_ok(p_key text) returns void
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
begin
  if not exists (select 1 from public.pf_copy_status where key_hash = encode(digest(p_key, 'sha256'), 'hex')) then
    raise exception 'Not allowed';
  end if;
end $$;
revoke all on function public.pf_copy_key_ok(text) from public, anon, authenticated;

-- What a copy holds: every table of this app, read from the database itself so a new one is never forgotten.
create or replace function public.pf_copy_tables(p_key text) returns text[]
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.pf_copy_key_ok(p_key);
  return (select array_agg(relname::text order by relname) from pg_class
           where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'pf\_%' and relname <> 'pf_copy_status');
end $$;

-- One page of one table, in a fixed order, with the table's own count so the script can tell if a row is missing.
create or replace function public.pf_copy_rows(p_key text, p_table text, p_from int) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare keys text; out jsonb;
begin
  if not p_table = any (public.pf_copy_tables(p_key)) then raise exception 'Not allowed'; end if;
  select string_agg(quote_ident(a.attname), ', ' order by array_position(i.indkey::int2[], a.attnum)) into keys
    from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
   where i.indrelid = format('public.%I', p_table)::regclass and i.indisprimary;
  -- The email importer's fingerprint stays here.
  execute format('select jsonb_build_object(''count'', (select count(*) from public.%1$I),
                    ''rows'', coalesce((select jsonb_agg(to_jsonb(x) - ''ingest_token_hash'') from (select * from public.%1$I order by %2$s offset $1 limit 1000) x), ''[]''))',
                 p_table, keys) into out using greatest(p_from, 0);
  return out;
end $$;

-- The script says how it went, so the app can speak up if the copies ever stop.
create or replace function public.pf_copy_done(p_key text, p_saved boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.pf_copy_key_ok(p_key);
  update public.pf_copy_status set checked_at = now(), saved_at = case when p_saved then now() else saved_at end where id = 1;
end $$;
revoke all on function public.pf_copy_tables(text), public.pf_copy_rows(text, text, int), public.pf_copy_done(text, boolean) from public, authenticated;
grant execute on function public.pf_copy_tables(text), public.pf_copy_rows(text, text, int), public.pf_copy_done(text, boolean) to anon;
