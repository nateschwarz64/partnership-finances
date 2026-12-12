-- A "season" per utility (the Christmas light show for electric): which months it covers,
-- so its usage and cost can be compared with normal months and with other years.
alter table public.pf_utilities add column season_name text, add column season_months int[];
update public.pf_utilities set season_name = 'Christmas show', season_months = '{12,1}' where name = 'Electric';
update public.pf_utilities set season_name = 'Summer watering', season_months = '{5,6,7,8,9}' where name = 'Water';
