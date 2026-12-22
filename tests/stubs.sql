-- Just enough of Supabase and Home HQ for this app's migrations to run on an empty Postgres (tests only).
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema auth; create schema storage; create schema extensions;
create extension if not exists pgcrypto schema extensions;
grant usage on schema auth, storage, extensions, public to anon, authenticated;
-- Supabase opens every new table to signed-in people and leaves the locking to row policies. Same here, so the tests see what they'd see.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create table public.household_emails (email text primary key, display_name text);
create table public.profiles (id uuid primary key, email text);
create function public.is_member() returns boolean language sql stable security definer set search_path = public, pg_temp as $$ select exists (select 1 from public.profiles where id = auth.uid()) $$;
create function public.today_mt() returns date language sql stable as $$ select (now() at time zone 'America/Denver')::date $$;
