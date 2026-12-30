-- Reasons to be grateful (top of Partners): all-time giving, the people who've given longest, giving anniversaries,
-- people who pray, gift cards. Worked out in the database so the whole history counts, however many gifts there are.
-- AIMS's own monthly money is never counted, the same as Personal support.
create or replace function public.pf_gratitude()
returns jsonb
language sql stable security invoker set search_path = public, pg_temp as $$
  with g as (
    select g.gift_date, g.amount_cents, g.partner_id,
           coalesce(g.partner_id::text, lower(trim(g.donor_name))) as who
      from pf_gifts g
      left join pf_partners p on p.id = g.partner_id
     where public.is_member()
       and (p.id is null or lower(trim(p.first_name || ' ' || p.last_name)) <> 'aims')
       and lower(trim(coalesce(g.donor_name, ''))) <> 'aims'
  ),
  t as (select public.today_mt() as d),
  givers as (
    select g.who, g.partner_id, min(g.gift_date) as first_on, max(g.gift_date) as last_on, count(*)::int as gifts
      from g group by g.who, g.partner_id
  ),
  -- Partners still on the list, by when they first gave.
  people as (
    select v.partner_id, v.first_on, v.last_on, v.gifts
      from givers v join pf_partners p on p.id = v.partner_id
     where p.archived_at is null
  ),
  months as (
    select date_trunc('month', g.gift_date)::date as month, sum(g.amount_cents)::bigint as cents from g group by 1
  )
  select case when not public.is_member() then null else jsonb_build_object(
    'given_cents', (select coalesce(sum(amount_cents), 0)::bigint from g),
    'gifts', (select count(*)::int from g),
    'givers', (select count(distinct who)::int from g where who is not null and who <> ''),
    'since', (select min(gift_date) from g),
    'best_month', (select jsonb_build_object('month', month, 'cents', cents) from months order by cents desc, month desc limit 1),
    'new_this_year', (select count(*)::int from givers, t where first_on >= date_trunc('year', t.d)),
    -- Given longest and still giving in the last 13 months.
    'longest', coalesce((select jsonb_agg(jsonb_build_object('partner_id', partner_id, 'since', first_on, 'gifts', gifts) order by first_on)
                  from (select * from people, t where last_on >= t.d - interval '13 months' order by first_on limit 12) x), '[]'::jsonb),
    -- First gave in this month of an earlier year.
    'anniversaries', coalesce((select jsonb_agg(jsonb_build_object('partner_id', partner_id, 'since', first_on, 'years', extract(year from t.d)::int - extract(year from first_on)::int) order by first_on)
                  from people, t where extract(month from first_on) = extract(month from t.d) and first_on < date_trunc('year', t.d)), '[]'::jsonb),
    'prays', (select count(*)::int from pf_partners where archived_at is null and prays),
    'churches', (select count(distinct lower(trim(church)))::int from pf_partners where archived_at is null and nullif(trim(church), '') is not null),
    'gift_cards', (select count(*)::int from pf_gift_cards),
    'gift_card_cents', (select coalesce(sum(amount_cents), 0)::bigint from pf_gift_cards)
  ) end
$$;
grant execute on function public.pf_gratitude() to authenticated;
