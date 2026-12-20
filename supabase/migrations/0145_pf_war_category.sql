-- A war can follow a fund or a category you sort into (Coffee Wars follows Food > Coffee).
-- Then only purchases sorted there count (Walmart groceries go to Grocery Wars, Walmart stuff to Stuff Wars),
-- and every store sorted there joins the war on its own.
alter table public.pf_wars
  add column category_id uuid references public.pf_categories(id) on delete set null,
  add column fund_id uuid references public.pf_funds(id) on delete set null;

update public.pf_wars w set category_id = c.id
  from public.pf_categories c
 where c.archived_at is null
   and lower(c.name) = case w.name when 'Coffee Wars' then 'coffee' when 'Grocery Wars' then 'grocery'
                                   when 'Gas Wars' then 'gas' when 'Streaming Wars' then 'streaming' end;

update public.pf_wars w set fund_id = f.id
  from public.pf_funds f
 where w.name = 'Stuff Wars' and f.archived_at is null and lower(f.name) = 'shopping';
