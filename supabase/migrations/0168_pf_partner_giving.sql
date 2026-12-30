-- Personal support: everything partners have given, month by month, never counting the money AIMS itself puts in
-- (gifts from the partner named AIMS). Added up in the database so all-time history isn't cut off by a row limit.
create or replace function public.pf_partner_giving_months()
returns table (month date, given_cents bigint, gifts int, givers int)
language sql stable security invoker set search_path = public, pg_temp as $$
  select date_trunc('month', g.gift_date)::date, sum(g.amount_cents)::bigint, count(*)::int,
         count(distinct coalesce(g.partner_id::text, lower(g.donor_name)))::int
    from pf_gifts g
    left join pf_partners p on p.id = g.partner_id
   where public.is_member()
     and (p.id is null or lower(trim(p.first_name || ' ' || p.last_name)) <> 'aims')
     and lower(trim(coalesce(g.donor_name, ''))) <> 'aims'
   group by 1
   order by 1 desc
$$;
grant execute on function public.pf_partner_giving_months() to authenticated;
