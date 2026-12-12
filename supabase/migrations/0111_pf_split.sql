-- Split one bank line (e.g. a Costco run) across several funds and categories.
-- The bank line stays as it came in, marked 'split' with no fund, so it's never counted;
-- each part is its own sorted line (split_of = the bank line) and the parts add up to it.

alter table public.pf_transactions drop constraint pf_transactions_status_check;
alter table public.pf_transactions add constraint pf_transactions_status_check
  check (status in ('to_sort','sorted','review','split'));

-- parts: [{ fund, category, amount_cents }] with amounts signed like the bank line.
create or replace function public.pf_split(p_id uuid, p_parts jsonb)
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.pf_transactions; total int; p jsonb; f public.pf_funds; n int := 0;
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  select * into t from public.pf_transactions where id = p_id and split_of is null for update;
  if t.id is null then raise exception 'Purchase not found'; end if;
  if jsonb_array_length(p_parts) < 2 then raise exception 'A split needs at least two parts'; end if;
  select sum((x->>'amount_cents')::int) into total from jsonb_array_elements(p_parts) x;
  if total <> t.amount_cents then raise exception 'The parts add up to % but the purchase is %', total, t.amount_cents; end if;

  delete from public.pf_transactions where split_of = p_id;
  for p in select * from jsonb_array_elements(p_parts) loop
    select * into f from public.pf_funds where id = (p->>'fund')::uuid;
    if f.id is null then raise exception 'Pick a fund for every part'; end if;
    if f.kind = 'spending' and nullif(p->>'category', '') is null then raise exception 'Pick a category for every part'; end if;
    if (p->>'amount_cents')::int = 0 then raise exception 'Each part needs an amount'; end if;
    insert into public.pf_transactions (account_id, tx_date, post_date, amount_cents, description, memo,
                                        source, fund_id, category_id, status, split_of)
    values (t.account_id, t.tx_date, t.post_date, (p->>'amount_cents')::int, t.description, t.memo,
            'manual', f.id, nullif(p->>'category', '')::uuid, 'to_sort', t.id);
    n := n + 1;
  end loop;
  update public.pf_transactions set status = 'split', fund_id = null, category_id = null, duplicate_of = null
   where id = p_id;
  return n;
end $$;
revoke all on function public.pf_split(uuid, jsonb) from public, anon;
grant execute on function public.pf_split(uuid, jsonb) to authenticated;

-- Put a split purchase back together (back to To sort).
create or replace function public.pf_unsplit(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_member() then raise exception 'Not allowed'; end if;
  delete from public.pf_transactions where split_of = p_id;
  update public.pf_transactions set status = 'to_sort' where id = p_id and status = 'split';
end $$;
revoke all on function public.pf_unsplit(uuid) from public, anon;
grant execute on function public.pf_unsplit(uuid) to authenticated;
