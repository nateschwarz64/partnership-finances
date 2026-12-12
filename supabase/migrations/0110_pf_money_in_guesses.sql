-- Money coming in is guessed separately from money going out, and only ever as
-- Money in / transfers, never as a spending category like Groceries.

alter table public.pf_rules add column money_in boolean not null default false;
alter table public.pf_rules drop constraint pf_rules_pkey;
alter table public.pf_rules add primary key (payee_key, money_in);

-- Learn money-in rules from how deposits were sorted before (latest choice wins).
insert into public.pf_rules (payee_key, money_in, fund_id, category_id, hits)
select distinct on (t.payee_key) t.payee_key, true, t.fund_id, t.category_id, 1
  from public.pf_transactions t join public.pf_funds f on f.id = t.fund_id
 where t.amount_cents > 0 and t.status = 'sorted' and t.payee_key <> '' and f.kind <> 'spending'
 order by t.payee_key, t.tx_date desc;

create or replace function public.pf_guess(p_payee_key text, p_amount int, out fund_id uuid, out category_id uuid)
language sql stable set search_path = public, pg_temp as $$
  select g.fund_id, g.category_id from (
    select r.fund_id, r.category_id, 1 as pri from public.pf_rules r
      join public.pf_funds f on f.id = r.fund_id
     where r.payee_key = p_payee_key and r.money_in = (p_amount > 0)
       and (p_amount < 0 or f.kind <> 'spending')
    union all
    select b.fund_id, b.category_id, 2 from public.pf_bills b
     where p_amount < 0 and b.archived_at is null and b.fund_id is not null and b.payee_key = p_payee_key
       and abs(abs(p_amount) - b.amount_cents) <= greatest(b.amount_cents * 0.15, 100)
  ) g order by g.pri limit 1
$$;

create or replace function public.pf_sort(p_ids uuid[], p_fund uuid, p_category uuid)
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  update public.pf_transactions set fund_id = p_fund, category_id = p_category,
         status = case when status = 'review' then 'to_sort' else status end, duplicate_of = null
   where id = any(p_ids);
  get diagnostics n = row_count;
  insert into public.pf_rules (payee_key, money_in, fund_id, category_id)
  select distinct on (payee_key, amount_cents > 0) payee_key, amount_cents > 0, p_fund, p_category
    from public.pf_transactions where id = any(p_ids) and payee_key <> ''
  on conflict (payee_key, money_in) do update set fund_id = excluded.fund_id, category_id = excluded.category_id,
     hits = public.pf_rules.hits + 1, updated_at = now();
  return n;
end $$;
revoke all on function public.pf_sort(uuid[], uuid, uuid) from public, anon;
grant execute on function public.pf_sort(uuid[], uuid, uuid) to authenticated;

-- Redo the guesses on everything still waiting to be sorted.
update public.pf_transactions t set guess_fund_id = g.fund_id, guess_category_id = g.category_id
  from public.pf_transactions t2 cross join lateral public.pf_guess(t2.payee_key, t2.amount_cents) g
 where t.id = t2.id and t.status in ('to_sort', 'review');
