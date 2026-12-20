-- Colorado Springs Utilities adds $8 of other charges every month on top of the four parts
-- (Nate's real payments match parts + $8 to the cent), so totals here match what was paid.
alter table public.pf_utilities add column default_cents int check (default_cents is null or default_cents >= 0);

insert into public.pf_utilities (name, icon, sort, default_cents)
select 'Other charges', '🧾', coalesce(max(sort), 0) + 1, 800 from public.pf_utilities
where not exists (select 1 from public.pf_utilities where name = 'Other charges');

insert into public.pf_utility_bills (utility_id, month, amount_cents)
select u.id, m.month, 800
  from (select distinct month from public.pf_utility_bills) m
 cross join public.pf_utilities u
 where u.name = 'Other charges'
on conflict (utility_id, month) do nothing;
