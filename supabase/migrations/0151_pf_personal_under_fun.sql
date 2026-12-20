-- Personal money sits under Fun so the budget stays organized. Each person's line is still its
-- own fund (its own monthly amount and rollover); parent_id only says where it's shown and picked.
alter table public.pf_funds add column parent_id uuid references public.pf_funds(id);
update public.pf_funds p set parent_id = f.id
  from public.pf_funds f
 where p.personal and f.slug = 'fun';
