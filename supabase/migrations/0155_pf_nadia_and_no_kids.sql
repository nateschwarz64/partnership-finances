-- Nadia gets her own personal line under Fun, just like Nate's and Janessa's:
-- her own monthly amount (set in the app) and her own rollover.
insert into public.pf_funds (slug, name, kind, carry_over, personal, parent_id, color, icon, sort)
select 'personal-nadia', 'Nadia''s personal', 'spending', true, true, f.id, '#F28FB1', '👶', 16
  from public.pf_funds f where f.slug = 'fun'
on conflict (slug) do nothing;
insert into public.pf_categories (fund_id, name)
select id, 'Personal spending' from public.pf_funds where slug = 'personal-nadia'
on conflict (fund_id, name) do nothing;

-- Kids goes away (Nate, Dec 20). Its purchases, store rules and bills move to existing lines:
--   Supplies, Clothes -> Housing > Home Supplies / Health & personal care > Clothing
--   Gifts & toys      -> Fun > Other Fun
create function pg_temp.line(p_slug text, p_name text) returns uuid language sql as $$
  select c.id from public.pf_categories c join public.pf_funds f on f.id = c.fund_id
   where f.slug = p_slug and lower(c.name) = lower(p_name) and c.archived_at is null limit 1
$$;
create function pg_temp.merge_line(p_from uuid, p_to uuid) returns void language plpgsql as $$
declare f uuid := (select fund_id from public.pf_categories where id = p_to);
begin
  if p_from is null or p_to is null or p_from = p_to then return; end if;
  update public.pf_transactions set category_id = p_to, fund_id = f where category_id = p_from;
  update public.pf_transactions set guess_category_id = p_to, guess_fund_id = f where guess_category_id = p_from;
  update public.pf_rules set category_id = p_to, fund_id = f where category_id = p_from;
  update public.pf_bills set category_id = p_to, fund_id = f where category_id = p_from;
  update public.pf_wars set category_id = p_to where category_id = p_from;
  update public.pf_categories set archived_at = now() where id = p_from;
end $$;

do $$
declare kids uuid := (select id from public.pf_funds where slug = 'baby' and archived_at is null);
begin
  if kids is null then return; end if;
  perform pg_temp.merge_line(pg_temp.line('baby', 'Supplies'), pg_temp.line('house', 'Home Supplies'));
  perform pg_temp.merge_line(pg_temp.line('baby', 'Clothes'), pg_temp.line('health', 'Clothing'));
  perform pg_temp.merge_line(pg_temp.line('baby', 'Gifts & toys'), pg_temp.line('fun', 'Other Fun'));
  -- Anything left (a line added later): back to To sort for a real home.
  update public.pf_transactions set fund_id = null, category_id = null, status = 'to_sort', auto_sorted = false
   where fund_id = kids and status <> 'split';
  update public.pf_transactions set guess_fund_id = null, guess_category_id = null where guess_fund_id = kids;
  delete from public.pf_rules where fund_id = kids;
  update public.pf_bills set fund_id = null, category_id = null where fund_id = kids;
  update public.pf_categories set archived_at = now() where fund_id = kids and archived_at is null;
  update public.pf_funds set archived_at = now(), spare_rank = null, updated_at = now() where id = kids;
end $$;
