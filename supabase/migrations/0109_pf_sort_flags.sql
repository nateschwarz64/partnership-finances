-- "Double-check": purchases whose sorting looks off, with a plain reason.
alter table public.pf_transactions add column checked_ok boolean not null default false;  -- "looks right", stop flagging

create or replace view public.pf_v_sort_flags with (security_invoker = true) as
with t as (
  select x.*, f.kind as fund_kind, f.name as fund_name
    from public.pf_transactions x left join public.pf_funds f on f.id = x.fund_id
   where x.status = 'sorted' and x.split_of is null and not x.checked_ok
),
-- Where each store usually goes.
usual as (
  select payee_key, fund_id, count(*) n, sum(count(*)) over (partition by payee_key) total,
         row_number() over (partition by payee_key order by count(*) desc) rk
    from t where payee_key <> '' group by payee_key, fund_id
),
cat_stats as (
  select category_id, percentile_cont(0.5) within group (order by abs(amount_cents)) med, count(*) n
    from t where category_id is not null and amount_cents < 0 group by category_id
)
select t.id, t.tx_date, t.amount_cents, t.description, t.fund_id, t.category_id, reason, sort_order from (
  -- 1. Same store, different fund than it usually goes to.
  select t.*, 'Usually goes to ' || uf.name || ' (' || u1.n || ' of ' || u1.total || ' times)' as reason, 1 as sort_order
    from t join usual u1 on u1.payee_key = t.payee_key and u1.rk = 1 and u1.n >= 3 and u1.total > u1.n
    join public.pf_funds uf on uf.id = u1.fund_id
   where t.fund_id <> u1.fund_id
  union all
  -- 2. Looks like money moving between our own accounts, but counted as spending.
  select t.*, 'Looks like a transfer or card payment, but counts as spending', 2
    from t where t.fund_kind = 'spending' and public.pf_is_transfer(t.description || ' ' || coalesce(t.memo, ''))
  union all
  -- 3. Money in sorted to a spending fund (fine for a refund, odd for a big deposit).
  select t.*, 'Money in, sorted as spending (a refund?)', 3
    from t where t.fund_kind = 'spending' and t.amount_cents >= 10000
  union all
  -- 4. Money out sorted as income.
  select t.*, 'Money out, sorted as Money in', 4
    from t where t.fund_kind = 'income' and t.amount_cents < 0
  union all
  -- 5. Much bigger than usual for its category.
  select t.*, 'Much bigger than usual for this category', 5
    from t join cat_stats c on c.category_id = t.category_id
   where c.n >= 5 and t.amount_cents < 0 and abs(t.amount_cents) > greatest(4 * c.med, 20000)
  union all
  -- 6. Spending with no category.
  select t.*, 'No category', 6
    from t where t.fund_kind = 'spending' and t.category_id is null
) t;
