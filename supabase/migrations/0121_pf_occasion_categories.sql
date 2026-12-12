-- "Occasion" categories (Date Night) are one-offs: sorting a Chick-fil-A date there shouldn't
-- teach the guesser that Chick-fil-A is now a date. They get a one-tap button instead.
alter table public.pf_categories add column occasion boolean not null default false;
update public.pf_categories c set occasion = true
  from public.pf_funds f where f.id = c.fund_id and f.slug = 'fun' and c.name ~* '^(date night|big dates)$';

create or replace function public.pf_sort(p_ids uuid[], p_fund uuid, p_category uuid)
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  update public.pf_transactions set fund_id = p_fund, category_id = p_category, auto_sorted = false,
         status = case when status = 'review' then 'to_sort' else status end, duplicate_of = null
   where id = any(p_ids);
  get diagnostics n = row_count;
  if not coalesce((select occasion from public.pf_categories where id = p_category), false) then
    insert into public.pf_rules (payee_key, money_in, fund_id, category_id)
    select distinct on (payee_key, amount_cents > 0) payee_key, amount_cents > 0, p_fund, p_category
      from public.pf_transactions where id = any(p_ids) and payee_key <> ''
    on conflict (payee_key, money_in) do update set fund_id = excluded.fund_id, category_id = excluded.category_id,
       hits = public.pf_rules.hits + 1, updated_at = now();
  end if;
  return n;
end $$;
revoke all on function public.pf_sort(uuid[], uuid, uuid) from public, anon;
grant execute on function public.pf_sort(uuid[], uuid, uuid) to authenticated;
