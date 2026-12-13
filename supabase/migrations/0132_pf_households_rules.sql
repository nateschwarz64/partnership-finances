-- Households: people who live together share an address and get one thank-you card.
create table public.pf_households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),     -- "The Smiths"
  address text,
  created_at timestamptz not null default now()
);
alter table public.pf_households enable row level security;
create policy member_all on public.pf_households for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.pf_households to authenticated;

alter table public.pf_partners
  add column household_id uuid references public.pf_households(id) on delete set null,
  add column how_met text,
  add column church text;

-- Merge a duplicate partner into another: everything moves over, the duplicate is hidden.
create or replace function public.pf_merge_partners(keep uuid, dup uuid) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if keep = dup then raise exception 'Pick two different people'; end if;
  update pf_gifts set partner_id = keep where partner_id = dup;
  update pf_pledges set partner_id = keep where partner_id = dup;
  update pf_partner_notes set partner_id = keep where partner_id = dup;
  update pf_partner_tasks set partner_id = keep where partner_id = dup;
  update pf_fund_gifts set partner_id = keep where partner_id = dup;
  insert into pf_year_thanks (partner_id, year, done_at, note)
    select keep, year, done_at, note from pf_year_thanks where partner_id = dup
    on conflict (partner_id, year) do nothing;
  delete from pf_year_thanks where partner_id = dup;
  update pf_partners k set
    email = coalesce(k.email, d.email), phone = coalesce(k.phone, d.phone), address = coalesce(k.address, d.address),
    preferred_contact = coalesce(k.preferred_contact, d.preferred_contact), birthday = coalesce(k.birthday, d.birthday),
    anniversary = coalesce(k.anniversary, d.anniversary), household_id = coalesce(k.household_id, d.household_id),
    how_met = coalesce(k.how_met, d.how_met), church = coalesce(k.church, d.church), bank_match = coalesce(k.bank_match, d.bank_match),
    prays = k.prays or d.prays, gives_monthly = k.gives_monthly or d.gives_monthly, gives_occasionally = k.gives_occasionally or d.gives_occasionally,
    in_signal = k.in_signal or d.in_signal, in_email_list = k.in_email_list or d.in_email_list,
    last_contact_on = greatest(k.last_contact_on, d.last_contact_on),
    tags = (select coalesce(array_agg(distinct t), '{}') from unnest(k.tags || d.tags) t),
    notes = nullif(concat_ws(E'\n', k.notes, d.notes), '')
  from pf_partners d where k.id = keep and d.id = dup;
  update pf_partners set archived_at = now() where id = dup;
end $$;
grant execute on function public.pf_merge_partners(uuid, uuid) to authenticated;

-- Follow-up rules we set up ("text monthly partners every month", "birthday text").
create table public.pf_task_rules (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'text' check (kind in ('thank','text','call','meet','email','pray','update','other')),
  title text not null check (length(trim(title)) > 0),
  who text not null default 'all' check (who in ('all','monthly','occasional','prays','signal','email','one')),
  partner_id uuid references public.pf_partners(id) on delete cascade,     -- when who = 'one'
  trigger text not null default 'every' check (trigger in ('every','birthday','anniversary')),
  every_days int check (every_days > 0),
  assignee text,
  paused boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.pf_task_rules enable row level security;
create policy member_all on public.pf_task_rules for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.pf_task_rules to authenticated;

alter table public.pf_partner_tasks add column rule_ids uuid[] not null default '{}';

-- Make the follow-ups the rules call for, a week ahead. One per household. When someone already
-- has an open follow-up within two weeks of the new one, fold it into that one instead of adding another.
create or replace function public.pf_run_task_rules() returns int
language plpgsql security invoker set search_path = public as $$
declare
  r record; p record; due date; last date; t record; made int := 0; today date := public.today_mt();
begin
  for r in select * from pf_task_rules where not paused loop
    for p in
      select distinct on (coalesce(x.household_id, x.id)) x.* from pf_partners x
       where x.archived_at is null
         and case r.who
               when 'one' then x.id = r.partner_id
               when 'monthly' then exists (select 1 from pf_pledges pl where pl.partner_id = x.id and (pl.start_date is null or pl.start_date <= today) and (pl.end_date is null or pl.end_date >= today))
               when 'occasional' then x.gives_occasionally or exists (select 1 from pf_gifts g where g.partner_id = x.id and g.kind = 'one_time' and g.gift_date > today - 730)
               when 'prays' then x.prays
               when 'signal' then x.in_signal
               when 'email' then x.in_email_list
               else true end
         and (r.trigger = 'every' or (r.trigger = 'birthday' and x.birthday is not null) or (r.trigger = 'anniversary' and x.anniversary is not null))
       order by coalesce(x.household_id, x.id), x.last_contact_on desc nulls last, x.id
    loop
      -- already waiting for this rule (anyone in the household)?
      if exists (select 1 from pf_partner_tasks k join pf_partners kp on kp.id = k.partner_id
                  where k.done_at is null and r.id = any(k.rule_ids)
                    and (kp.id = p.id or (p.household_id is not null and kp.household_id = p.household_id))) then continue; end if;
      if r.trigger = 'every' then
        select max(k.done_at)::date into last from pf_partner_tasks k join pf_partners kp on kp.id = k.partner_id
         where r.id = any(k.rule_ids) and (kp.id = p.id or (p.household_id is not null and kp.household_id = p.household_id));
        last := greatest(last, p.last_contact_on, r.created_at::date - r.every_days + 7);
        due := greatest(coalesce(last + r.every_days, today), today);
      else
        due := make_date(extract(year from today)::int, extract(month from case r.trigger when 'birthday' then p.birthday else p.anniversary end)::int,
                         least(extract(day from case r.trigger when 'birthday' then p.birthday else p.anniversary end)::int, 28));
        if due < today then due := (due + interval '1 year')::date; end if;
        -- done for this year's date already?
        if exists (select 1 from pf_partner_tasks k where k.partner_id = p.id and r.id = any(k.rule_ids) and k.done_at::date > due - 30) then continue; end if;
      end if;
      if due > today + 7 then continue; end if;

      select k.* into t from pf_partner_tasks k join pf_partners kp on kp.id = k.partner_id
       where k.done_at is null and (kp.id = p.id or (p.household_id is not null and kp.household_id = p.household_id))
         and abs(coalesce(k.due_on, today) - due) <= 14
       order by k.due_on nulls last limit 1;
      if found then
        update pf_partner_tasks set rule_ids = rule_ids || r.id,
               title = case when position(lower(r.title) in lower(title)) > 0 then title else title || ' + ' || r.title end,
               due_on = least(coalesce(due_on, due), due)
         where id = t.id;
      else
        insert into pf_partner_tasks (partner_id, kind, title, due_on, assignee, rule_ids)
        values (p.id, r.kind, r.title, due, r.assignee, array[r.id]);
      end if;
      made := made + 1;
    end loop;
  end loop;
  return made;
end $$;
grant execute on function public.pf_run_task_rules() to authenticated;
