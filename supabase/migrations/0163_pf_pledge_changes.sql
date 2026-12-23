-- When a partner gives more, less, or takes a break. The old promise keeps its dates so each month's
-- history stays true, and the new one starts on the day it changes. Support and To raise follow by date.

-- ---------- a new monthly amount ----------
create or replace function public.pf_change_pledge(p_pledge uuid, p_amount int, p_from date) returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare old pf_pledges; id uuid;
begin
  if p_amount is null or p_amount <= 0 then raise exception 'Add the new amount'; end if;
  if p_from is null then raise exception 'Pick a date'; end if;
  select * into old from pf_pledges where pf_pledges.id = p_pledge;
  if not found then raise exception 'That promise is gone'; end if;
  if old.end_date is not null and old.end_date < p_from then raise exception 'That promise had already ended'; end if;
  if old.amount_cents = p_amount then raise exception 'That''s the same amount'; end if;
  -- Changed before it ever started: just fix the amount.
  if old.start_date >= p_from then
    update pf_pledges set amount_cents = p_amount, start_date = coalesce(start_date, p_from) where pf_pledges.id = p_pledge;
    return p_pledge;
  end if;
  update pf_pledges set end_date = p_from - 1 where pf_pledges.id = p_pledge;
  insert into pf_pledges (partner_id, amount_cents, start_date, end_date, method, notes)
  values (old.partner_id, p_amount, p_from, old.end_date, old.method, old.notes) returning pf_pledges.id into id;
  return id;
end $$;
grant execute on function public.pf_change_pledge(uuid, int, date) to authenticated;

-- ---------- a break ----------
-- Nothing is promised from p_from up to p_back; then the same amount starts again on p_back.
create or replace function public.pf_pause_pledge(p_pledge uuid, p_from date, p_back date) returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare old pf_pledges; id uuid;
begin
  if p_from is null or p_back is null then raise exception 'Pick both dates'; end if;
  if p_back <= p_from then raise exception 'They need to start again after the break begins'; end if;
  select * into old from pf_pledges where pf_pledges.id = p_pledge;
  if not found then raise exception 'That promise is gone'; end if;
  if old.end_date is not null and old.end_date < p_from then raise exception 'That promise had already ended'; end if;
  if old.start_date is not null and old.start_date >= p_from then
    -- Not started yet: push the start back instead.
    update pf_pledges set start_date = p_back where pf_pledges.id = p_pledge;
    return p_pledge;
  end if;
  update pf_pledges set end_date = p_from - 1 where pf_pledges.id = p_pledge;
  insert into pf_pledges (partner_id, amount_cents, start_date, end_date, method, notes)
  values (old.partner_id, old.amount_cents, p_back, old.end_date, old.method, old.notes) returning pf_pledges.id into id;
  return id;
end $$;
grant execute on function public.pf_pause_pledge(uuid, date, date) to authenticated;
