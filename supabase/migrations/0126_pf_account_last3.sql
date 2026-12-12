-- Alert emails often show only the last 3 digits of an account. Match accounts on the last 3
-- digits (whether 3 or 4 were saved), as well as by name.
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
     where archived_at is null and (lower(name) = lower(r->>'account')
          or (r->>'account' ~ '^[0-9]{3,4}$' and right(last4, 3) = right(r->>'account', 3))) limit 1;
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
