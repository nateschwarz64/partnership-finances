-- Charges that look like regular monthly bills: the same store, a similar amount,
-- in at least 3 of the last 6 finished months. Ones already saved as bills are left out.
create or replace view public.pf_v_bill_suggestions with (security_invoker = true) as
with recent as (
  select t.payee_key, t.description, t.tx_date, -t.amount_cents as cents, t.fund_id, t.category_id
    from public.pf_transactions t join public.pf_funds f on f.id = t.fund_id
   where t.status = 'sorted' and t.amount_cents < 0 and f.kind = 'spending' and t.payee_key <> ''
     and t.tx_date >= (date_trunc('month', public.today_mt()) - interval '6 months')::date
     and t.tx_date < date_trunc('month', public.today_mt())::date
),
per_store as (
  select payee_key,
         count(distinct date_trunc('month', tx_date)) as months,
         count(*) as lines,
         percentile_disc(0.5) within group (order by cents) as typical_cents,
         percentile_disc(0.5) within group (order by extract(day from tx_date)::int) as typical_day,
         (array_agg(description order by tx_date desc))[1] as description,
         mode() within group (order by fund_id) as fund_id,
         mode() within group (order by category_id) as category_id
    from recent group by payee_key
)
select p.* from per_store p
 where p.months >= 3 and p.lines <= p.months + 1          -- about once a month, not a store you visit weekly
   and (select count(*) from recent r where r.payee_key = p.payee_key
         and abs(r.cents - p.typical_cents) <= greatest(p.typical_cents * 0.2, 200)) >= 3   -- steady amount
   and not exists (select 1 from public.pf_bills b where b.archived_at is null and b.payee_key = p.payee_key);
grant select on public.pf_v_bill_suggestions to authenticated;
