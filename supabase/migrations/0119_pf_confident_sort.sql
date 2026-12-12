-- Confidence sorter: when a store has always gone to the same fund and category (at least 4 times
-- in the last year, 90%+ the same) and the amount is normal for it, new lines are sorted for you.
-- They're flagged auto_sorted so the app can list them for a quick look or undo.
alter table public.pf_transactions add column auto_sorted boolean not null default false;
create index pf_tx_auto on public.pf_transactions (auto_sorted) where auto_sorted;

create or replace function public.pf_confident(p_payee_key text, p_amount int, out fund_id uuid, out category_id uuid)
language sql stable set search_path = public, pg_temp as $$
  with hist as (
    select t.fund_id, t.category_id, abs(t.amount_cents) amt
      from public.pf_transactions t join public.pf_funds f on f.id = t.fund_id
     where t.payee_key = p_payee_key and p_payee_key <> '' and t.status = 'sorted' and t.split_of is null
       and sign(t.amount_cents) = sign(p_amount) and t.tx_date >= public.today_mt() - 365
       and f.kind in ('spending', 'income', 'transfer') and f.goal_cents is null
  ), top as (
    select h.fund_id, h.category_id, count(*) n, (select count(*) from hist) total,
           percentile_disc(0.5) within group (order by h.amt) med
      from hist h group by 1, 2 order by n desc limit 1
  )
  select top.fund_id, top.category_id from top join public.pf_funds f on f.id = top.fund_id
   where top.n >= 4 and top.n >= 0.9 * top.total
     and (f.kind <> 'spending' or top.category_id is not null)
     and abs(p_amount) <= top.med * 3 + 2000
$$;

create or replace function public.pf_import_rows(p_source text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r jsonb; acct uuid; amt int; d date; k text; pk text; existing uuid; lookalike uuid; g record; cf uuid; cc uuid; transfer uuid; is_transfer boolean;
  added int := 0; skipped int := 0; matched int := 0; held int := 0;
begin
  if coalesce(current_setting('pf.ingest', true), '') <> 'on' and not public.is_member() then raise exception 'Not allowed'; end if;
  if p_source not in ('alert','csv','manual') then raise exception 'Unknown source %', p_source; end if;
  select id into transfer from public.pf_funds where kind = 'transfer' and archived_at is null order by sort limit 1;
  for r in select * from jsonb_array_elements(p_rows) loop
    k := nullif(r->>'key', '');
    if k is not null and exists (select 1 from public.pf_transactions where import_key = k
         or (public.pf_key_core(k) is not null and public.pf_key_core(import_key) = public.pf_key_core(k))) then
      skipped := skipped + 1; continue;
    end if;
    select id into acct from public.pf_accounts
     where archived_at is null and (lower(name) = lower(r->>'account') or last4 = r->>'account') limit 1;
    amt := (r->>'amount_cents')::int;
    d := (r->>'date')::date;
    pk := public.pf_payee_key(coalesce(nullif(r->>'memo', ''), r->>'description'));

    -- Same account and amount within 4 days, from the other source: it's the same purchase.
    select id into existing from public.pf_transactions t
     where (t.account_id is null or acct is null or t.account_id = acct) and t.amount_cents = amt
       and abs(t.tx_date - d) <= 4 and t.source <> p_source and t.split_of is null
       and not t.confirmed_by_statement
     order by abs(t.tx_date - d) limit 1;
    if existing is not null then
      update public.pf_transactions set
        confirmed_by_statement = confirmed_by_statement or p_source = 'csv',
        post_date = coalesce((r->>'post_date')::date, post_date),
        description = case when p_source = 'csv' then coalesce(r->>'description', description) else description end
      where id = existing;
      matched := matched + 1;
      continue;
    end if;

    select * into g from public.pf_guess(pk, amt);
    -- Same store and amount within 4 days from the same source: hold so we can check it isn't a repeat.
    -- Two identical lines in the same bank download (two coffees on one day) are both real.
    select t.id into lookalike from public.pf_transactions t where t.payee_key = pk and t.amount_cents = amt
       and abs(t.tx_date - d) <= 4 and t.split_of is null
       and not (t.import_key is not null and k is not null
                and regexp_replace(t.import_key, '#\d+$', '') = regexp_replace(k, '#\d+$', ''))
     limit 1;
    is_transfer := public.pf_is_transfer(coalesce(r->>'description', '') || ' ' || coalesce(r->>'memo', ''));
    -- Stores you always sort the same way get sorted for you (and listed so you can glance or undo).
    cf := null; cc := null;
    if lookalike is null and not is_transfer then select x.fund_id, x.category_id into cf, cc from public.pf_confident(pk, amt) x; end if;
    insert into public.pf_transactions
      (account_id, tx_date, post_date, amount_cents, description, memo, source, import_key,
       confirmed_by_statement, fund_id, category_id, guess_fund_id, guess_category_id, status, duplicate_of, auto_sorted)
    values
      (acct, d, (r->>'post_date')::date, amt, coalesce(r->>'description', ''), r->>'memo', p_source, k,
       p_source = 'csv',
       case when is_transfer then transfer else cf end, cc,
       g.fund_id, g.category_id,
       case when lookalike is not null then 'review' else 'to_sort' end, lookalike, cf is not null);
    added := added + 1;
    if lookalike is not null then held := held + 1; end if;
  end loop;
  return jsonb_build_object('added', added, 'skipped', skipped, 'matched', matched, 'held', held);
end $$;

-- Re-sorting something by hand clears the "sorted for you" flag.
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
  insert into public.pf_rules (payee_key, money_in, fund_id, category_id)
  select distinct on (payee_key, amount_cents > 0) payee_key, amount_cents > 0, p_fund, p_category
    from public.pf_transactions where id = any(p_ids) and payee_key <> ''
  on conflict (payee_key, money_in) do update set fund_id = excluded.fund_id, category_id = excluded.category_id,
     hits = public.pf_rules.hits + 1, updated_at = now();
  return n;
end $$;
revoke all on function public.pf_sort(uuid[], uuid, uuid) from public, anon;
grant execute on function public.pf_sort(uuid[], uuid, uuid) to authenticated;

-- Sort what's already waiting the same way.
update public.pf_transactions t set fund_id = c.fund_id, category_id = c.category_id, auto_sorted = true
  from public.pf_transactions t2 cross join lateral public.pf_confident(t2.payee_key, t2.amount_cents) c
 where t.id = t2.id and t.status = 'to_sort' and t.fund_id is null and t.split_of is null and c.fund_id is not null;
