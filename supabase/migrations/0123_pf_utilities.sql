-- Utilities: each bill's parts (electric, gas, water, wastewater) month by month, with optional
-- usage from the bill so the app can tell a higher rate apart from using more.
create table public.pf_utilities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  unit text,
  icon text,
  sort int not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.pf_utility_bills (
  id uuid primary key default gen_random_uuid(),
  utility_id uuid not null references public.pf_utilities(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  amount_cents int not null check (amount_cents >= 0),
  usage numeric check (usage is null or usage >= 0),
  peak_cents int check (peak_cents is null or peak_cents >= 0),
  on_peak_usage numeric check (on_peak_usage is null or on_peak_usage >= 0),
  note text,
  created_at timestamptz not null default now(),
  unique (utility_id, month)
);
-- The utility's published prices, by the date they took effect. Used to take the daily fees
-- out before comparing rates, and to price on-peak electric against off-peak.
create table public.pf_utility_rates (
  id uuid primary key default gen_random_uuid(),
  utility_id uuid not null references public.pf_utilities(id) on delete cascade,
  effective_from date not null,
  daily_fee numeric not null default 0,
  per_unit numeric,
  on_peak numeric,
  off_peak numeric,
  note text,
  unique (utility_id, effective_from)
);
create index pf_utility_bills_month on public.pf_utility_bills (month);

alter table public.pf_utilities enable row level security;
alter table public.pf_utility_bills enable row level security;
alter table public.pf_utility_rates enable row level security;
create policy member_all on public.pf_utility_rates for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.pf_utility_rates to authenticated;
create policy member_all on public.pf_utilities for all to authenticated using (public.is_member()) with check (public.is_member());
create policy member_all on public.pf_utility_bills for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.pf_utilities, public.pf_utility_bills to authenticated;

insert into public.pf_utilities (name, unit, icon, sort) values
  ('Electric', 'kWh', '⚡', 1), ('Gas', 'Ccf', '🔥', 2), ('Water', 'cubic feet', '💧', 3), ('Wastewater', 'cubic feet', '🚿', 4);

-- Colorado Springs Utilities residential rate sheet, effective Oct 1, 2026 (inside city).
-- Per-unit prices include the cost adjustments and capacity charges billed per unit.
insert into public.pf_utility_rates (utility_id, effective_from, daily_fee, per_unit, on_peak, off_peak, note)
select u.id, date '2026-10-01', r.daily_fee, r.per_unit, r.on_peak, r.off_peak, r.note
  from public.pf_utilities u join (values
    ('Electric', 0.6832, null::numeric, 0.1889, 0.0978, 'Standard Time-of-Day: on-peak 5-9 pm weekdays (energy .1451 + ECA .0372 + capacity .0066); off-peak .0726 + .0186 + .0066'),
    ('Gas', 0.4093, 0.5046, null, null, 'Per Ccf: .2125 + gas cost adjustment .1994 + capacity .0802 + Clean Heat .0125. The gas cost adjustment changes often'),
    ('Water', 0.8512, 0.0578, null, null, 'Per cubic foot: first 999 cf .0578, 1,000-2,499 cf .0721, 2,500+ cf .1083'),
    ('Wastewater', 0.6111, 0.0319, null, null, 'Per cubic foot')
  ) r(name, daily_fee, per_unit, on_peak, off_peak, note) on r.name = u.name;
