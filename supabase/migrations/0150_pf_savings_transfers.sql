-- Money moved to and from the brokerage (savings & investments) counts in Savings / Investments
-- instead of "Not counted", so the Budget page can show what moved into savings each month (Nate, Dec 20).
insert into public.pf_categories (fund_id, name)
select id, 'Transfers to savings' from public.pf_funds where slug = 'save'
on conflict (fund_id, name) do nothing;

update public.pf_transactions t
   set fund_id = c.fund_id, category_id = c.id, guess_fund_id = null, guess_category_id = null
  from public.pf_categories c join public.pf_funds f on f.id = c.fund_id
 where f.slug = 'save' and c.name = 'Transfers to savings'
   and t.fund_id = (select id from public.pf_funds where slug = 'transfer')
   and (t.description ilike 'funds transfer to brokerage%' or t.description ilike 'funds transfer from brokerage%');

-- Learned stores: future brokerage transfers sort there too.
update public.pf_rules r set fund_id = c.fund_id, category_id = c.id
  from public.pf_categories c join public.pf_funds f on f.id = c.fund_id
 where f.slug = 'save' and c.name = 'Transfers to savings' and r.payee_key = 'funds transfer';
