-- App Wars: which subscriptions cost the most, from everything sorted as Misc > Software.
insert into public.pf_wars (name, sort, category_id)
select 'App Wars', coalesce((select max(sort) from public.pf_wars), 0) + 1, c.id
  from public.pf_categories c join public.pf_funds f on f.id = c.fund_id
 where lower(c.name) = 'software' and lower(f.name) = 'misc' and c.archived_at is null
   and not exists (select 1 from public.pf_wars where name = 'App Wars')
 limit 1;
