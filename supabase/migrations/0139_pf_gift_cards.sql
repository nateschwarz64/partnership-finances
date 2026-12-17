-- Gift cards partners give us (a Target card for Christmas, coffee cards, a restaurant card for date night).
-- Kept for thank-yous and so they get used. Not partner support, not household income, and not in the budget:
-- nothing goes through the bank. Never store the card number or PIN here.
create table public.pf_gift_cards (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid references public.pf_partners(id) on delete set null,
  giver text not null,                          -- typed name; the partner's name when linked
  store text not null,                          -- where it can be used: Target, Starbucks, Visa...
  amount_cents int not null check (amount_cents > 0),
  given_on date not null default public.today_mt(),
  occasion text,                                -- Christmas, Birthday, For the baby, Thank you, Just because
  note text,
  thanked_at date,
  used_up_on date,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index pf_gift_cards_partner on public.pf_gift_cards (partner_id);
create index pf_gift_cards_given on public.pf_gift_cards (given_on desc);
alter table public.pf_gift_cards enable row level security;
create policy member_all on public.pf_gift_cards for all to authenticated using (public.is_member()) with check (public.is_member());

-- Merging duplicate partners moves their gift cards too.
create or replace function public.pf_merge_partners(keep uuid, dup uuid) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if keep = dup then raise exception 'Pick two different people'; end if;
  update pf_gifts set partner_id = keep where partner_id = dup;
  update pf_pledges set partner_id = keep where partner_id = dup;
  update pf_partner_notes set partner_id = keep where partner_id = dup;
  update pf_partner_tasks set partner_id = keep where partner_id = dup;
  update pf_fund_gifts set partner_id = keep where partner_id = dup;
  update pf_gift_cards set partner_id = keep where partner_id = dup;
  insert into pf_year_thanks (partner_id, year, done_at, note)
    select keep, year, done_at, note from pf_year_thanks where partner_id = dup
    on conflict (partner_id, year) do nothing;
  delete from pf_year_thanks where partner_id = dup;
  update pf_partners k set
    email = coalesce(k.email, d.email), phone = coalesce(k.phone, d.phone), address = coalesce(k.address, d.address),
    preferred_contact = coalesce(k.preferred_contact, d.preferred_contact), birthday = coalesce(k.birthday, d.birthday),
    anniversary = coalesce(k.anniversary, d.anniversary), household_id = coalesce(k.household_id, d.household_id),
    how_met = coalesce(k.how_met, d.how_met), church = coalesce(k.church, d.church), family = coalesce(k.family, d.family), bank_match = coalesce(k.bank_match, d.bank_match),
    prays = k.prays or d.prays, gives_monthly = k.gives_monthly or d.gives_monthly, gives_occasionally = k.gives_occasionally or d.gives_occasionally,
    in_signal = k.in_signal or d.in_signal, in_email_list = k.in_email_list or d.in_email_list,
    last_contact_on = greatest(k.last_contact_on, d.last_contact_on),
    tags = (select coalesce(array_agg(distinct t), '{}') from unnest(k.tags || d.tags) t),
    aliases = (select coalesce(array_agg(distinct a), '{}') from unnest(k.aliases || d.aliases || array[trim(d.first_name || ' ' || d.last_name)]) a
               where a <> '' and lower(a) <> lower(trim(k.first_name || ' ' || k.last_name))),
    notes = nullif(concat_ws(E'\n', k.notes, d.notes), '')
  from pf_partners d where k.id = keep and d.id = dup;
  update pf_partners set archived_at = now() where id = dup;
end $$;
