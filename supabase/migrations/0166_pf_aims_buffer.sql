-- The AIMS account is the buffer behind the AIMS part of our pay: when donations dip, AIMS keeps paying from it.
-- How big that buffer is: its balance, and about how many months of AIMS pay it covers.
-- Monthly AIMS pay = the average pay on the last 6 statements, twice a month. The account is the one the
-- statement import updates (the first active account with AIMS in its name). It's never counted as checking or savings.
create or replace function public.pf_aims_buffer()
returns table (account_id uuid, name text, balance_cents int, balance_on date, monthly_pay_cents int, months numeric)
language sql stable security invoker set search_path = public, pg_temp as $$
  with a as (
    select id, name, balance_cents, balance_on from public.pf_accounts
     where archived_at is null and name ilike '%aims%' order by sort limit 1
  ), pay as (
    select (round(avg(net_pay_cents)) * 2)::int as monthly
      from (select net_pay_cents from public.pf_support_statements where net_pay_cents > 0 order by pay_date desc limit 6) s
  )
  select a.id, a.name, a.balance_cents, a.balance_on, pay.monthly,
         case when pay.monthly > 0 and a.balance_cents is not null then round(a.balance_cents::numeric / pay.monthly, 1) end
    from a cross join pay
   where public.is_member()
$$;
grant execute on function public.pf_aims_buffer() to authenticated;
