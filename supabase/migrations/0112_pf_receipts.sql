-- Optional receipt photos. Snap one after buying; it attaches itself to the purchase
-- with the same amount within a few days when the bank line arrives.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pf-receipts', 'pf-receipts', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy pf_receipts_select on storage.objects for select to authenticated using (bucket_id = 'pf-receipts' and public.is_member());
create policy pf_receipts_insert on storage.objects for insert to authenticated with check (bucket_id = 'pf-receipts' and public.is_member());
create policy pf_receipts_delete on storage.objects for delete to authenticated using (bucket_id = 'pf-receipts' and public.is_member());

create table public.pf_receipts (
  id uuid primary key default gen_random_uuid(),
  path text not null,                          -- file in the pf-receipts bucket
  taken_on date not null default public.today_mt(),
  amount_cents int check (amount_cents is null or amount_cents > 0),  -- total on the receipt, if typed
  note text,
  tx_id uuid references public.pf_transactions(id) on delete set null,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index pf_receipts_tx on public.pf_receipts (tx_id);
alter table public.pf_receipts enable row level security;
create policy member_all on public.pf_receipts for all to authenticated using (public.is_member()) with check (public.is_member());

-- The purchase a receipt belongs to: same amount (spent), within 5 days after (or 1 before) the photo,
-- not already holding a receipt. Nearest date wins.
create or replace function public.pf_receipt_match(p_amount int, p_on date) returns uuid
language sql stable set search_path = public, pg_temp as $$
  select t.id from public.pf_transactions t
   where t.amount_cents = -p_amount and t.split_of is null and t.status <> 'review'
     and t.tx_date between p_on - 1 and p_on + 5
     and not exists (select 1 from public.pf_receipts r where r.tx_id = t.id)
   order by abs(t.tx_date - p_on), t.created_at limit 1
$$;

-- New receipt: attach now if the purchase is already here.
create or replace function public.pf_receipt_before() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.tx_id is null and new.amount_cents is not null then
    new.tx_id := public.pf_receipt_match(new.amount_cents, new.taken_on);
  end if;
  return new;
end $$;
create trigger pf_receipt_before before insert or update of amount_cents, taken_on on public.pf_receipts
  for each row execute function public.pf_receipt_before();

-- New bank line: pick up a receipt that was waiting for it.
create or replace function public.pf_tx_receipt_after() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.amount_cents < 0 and new.split_of is null then
    update public.pf_receipts r set tx_id = new.id
     where r.id = (select r2.id from public.pf_receipts r2
                    where r2.tx_id is null and r2.amount_cents = -new.amount_cents
                      and new.tx_date between r2.taken_on - 1 and r2.taken_on + 5
                      and not exists (select 1 from public.pf_receipts r3 where r3.tx_id = new.id)
                    order by abs(new.tx_date - r2.taken_on) limit 1);
  end if;
  return null;
end $$;
create trigger pf_tx_receipt_after after insert on public.pf_transactions
  for each row execute function public.pf_tx_receipt_after();

-- Split parts point at the bank line's receipt through split_of, so nothing extra is needed.
