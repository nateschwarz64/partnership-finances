-- Overview page: income sources (salary vs. clergy housing allowance) and household facts,
-- typed in by Nate and Janessa for conversations like a SNAP interview.

create table public.pf_income_sources (
  id uuid primary key default gen_random_uuid(),
  name text not null,                                 -- "AIMS salary", "Housing allowance"
  kind text not null default 'salary' check (kind in ('salary','housing_allowance','other')),
  monthly_gross_cents int not null default 0 check (monthly_gross_cents >= 0),
  person text,                                        -- whose income
  notes text,
  sort int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger pf_income_sources_touch before update on public.pf_income_sources for each row execute function public.pf_touch();
alter table public.pf_income_sources enable row level security;
create policy member_all on public.pf_income_sources for all to authenticated using (public.is_member()) with check (public.is_member());

alter table public.pf_settings add column household_size int, add column household_notes text;
grant select (household_size, household_notes) on public.pf_settings to authenticated;
grant update (household_size, household_notes) on public.pf_settings to authenticated;
