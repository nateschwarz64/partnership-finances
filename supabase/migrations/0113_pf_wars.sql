-- Spending wars: friendly head-to-heads between stores (Chick-fil-A vs Raising Cane's).
-- A contender matches bank lines whose store name contains its text.
create table public.pf_wars (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create table public.pf_war_contenders (
  id uuid primary key default gen_random_uuid(),
  war_id uuid not null references public.pf_wars(id) on delete cascade,
  label text not null,          -- what to call it
  match text not null,          -- text found in the store name (lowercase)
  created_at timestamptz not null default now()
);
alter table public.pf_wars enable row level security;
alter table public.pf_war_contenders enable row level security;
create policy member_all on public.pf_wars for all to authenticated using (public.is_member()) with check (public.is_member());
create policy member_all on public.pf_war_contenders for all to authenticated using (public.is_member()) with check (public.is_member());

insert into public.pf_wars (name, sort) values
  ('Chicken Wars', 1), ('Coffee Wars', 2), ('Grocery Wars', 3), ('Gas Wars', 4),
  ('Streaming Wars', 5), ('Home Improvement Wars', 6), ('Stuff Wars', 7);

-- Start each war with the well-known stores you've actually been to.
insert into public.pf_war_contenders (war_id, label, match)
select w.id, s.label, s.match
  from (values
    ('Chicken Wars', 'Chick-fil-A', 'chick'), ('Chicken Wars', 'Raising Cane''s', 'cane'), ('Chicken Wars', 'Popeyes', 'popeyes'),
    ('Chicken Wars', 'KFC', 'kfc'), ('Chicken Wars', 'Wingstop', 'wingstop'), ('Chicken Wars', 'Slim Chickens', 'slim chicken'),
    ('Coffee Wars', 'Starbucks', 'starbucks'), ('Coffee Wars', 'Dutch Bros', 'dutch bros'), ('Coffee Wars', 'Scooter''s', 'scooter'),
    ('Coffee Wars', 'Ziggi''s', 'ziggi'), ('Coffee Wars', 'Black Rock', 'black rock'), ('Coffee Wars', 'Peet''s', 'peet'),
    ('Grocery Wars', 'King Soopers', 'king soopers'), ('Grocery Wars', 'Safeway', 'safeway'), ('Grocery Wars', 'Sprouts', 'sprouts'),
    ('Grocery Wars', 'Trader Joe''s', 'trader joe'), ('Grocery Wars', 'Aldi', 'aldi'), ('Grocery Wars', 'Whole Foods', 'whole foods'),
    ('Grocery Wars', 'Walmart', 'walmart'), ('Grocery Wars', 'Costco', 'costco'), ('Grocery Wars', 'Natural Grocers', 'natural grocers'),
    ('Gas Wars', 'Shell', 'shell'), ('Gas Wars', 'Conoco', 'conoco'), ('Gas Wars', 'Phillips 66', 'phillips 66'),
    ('Gas Wars', 'Maverik', 'maverik'), ('Gas Wars', 'Sinclair', 'sinclair'), ('Gas Wars', 'Loaf N Jug', 'loaf n jug'), ('Gas Wars', 'Exxon', 'exxon'),
    ('Streaming Wars', 'Netflix', 'netflix'), ('Streaming Wars', 'Hulu', 'hulu'), ('Streaming Wars', 'Disney+', 'disney'),
    ('Streaming Wars', 'Spotify', 'spotify'), ('Streaming Wars', 'YouTube', 'youtube'), ('Streaming Wars', 'Peacock', 'peacock'),
    ('Streaming Wars', 'Paramount+', 'paramount'), ('Streaming Wars', 'Max', 'hbo'),
    ('Home Improvement Wars', 'Home Depot', 'home depot'), ('Home Improvement Wars', 'Lowe''s', 'lowe'), ('Home Improvement Wars', 'Ace Hardware', 'ace hardware'),
    ('Stuff Wars', 'Amazon', 'amazon'), ('Stuff Wars', 'Target', 'target'), ('Stuff Wars', 'Walmart', 'walmart'), ('Stuff Wars', 'Costco', 'costco')
  ) s(war, label, match)
  join public.pf_wars w on w.name = s.war
 where exists (select 1 from public.pf_transactions t where t.payee_key like '%' || s.match || '%' and t.amount_cents < 0);
