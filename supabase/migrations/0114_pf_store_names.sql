-- Your own name for a store. Applies to every line from that store, past and future.
create table public.pf_store_names (
  payee_key text primary key,
  name text not null check (length(trim(name)) > 0),
  updated_at timestamptz not null default now()
);
alter table public.pf_store_names enable row level security;
create policy member_all on public.pf_store_names for all to authenticated using (public.is_member()) with check (public.is_member());
