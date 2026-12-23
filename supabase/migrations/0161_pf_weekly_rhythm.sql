-- The weekly rhythm (app review step 2, Dec 22). A few partners a week to reach out to, shared between the two of us,
-- instead of everyone at once. One tap records who reached out, how and when. Someone whose monthly gift didn't arrive
-- goes on the list to check on, and the group updates have their own reminder.

-- ---------- settings ----------
alter table public.pf_settings
  add column weekly_touches int not null default 5 check (weekly_touches between 0 and 20),  -- 0 = paused
  add column monthly_update boolean not null default true,    -- Signal, first week of the month
  add column quarterly_email boolean not null default true;   -- longer email, January, April, July, October
grant select (weekly_touches, monthly_update, quarterly_email) on public.pf_settings to authenticated;
grant update (weekly_touches, monthly_update, quarterly_email) on public.pf_settings to authenticated;

-- Empty = givers are on the list by themselves. 'in' adds someone who doesn't give, 'out' leaves someone alone.
alter table public.pf_partners add column weekly text check (weekly in ('in', 'out'));

-- ---------- history: who reached out, how and when ----------
alter table public.pf_partner_notes
  add column who text,                                 -- which of us
  add column contact_before date,                      -- "last in touch" before this, for Undo
  add column task_ids uuid[] not null default '{}';    -- what it ticked off, for Undo
-- The single "last in touch" dates become each person's first entry, so logging a new one doesn't lose them.
insert into public.pf_partner_notes (partner_id, noted_on, kind, note, created_by)
select p.id, p.last_contact_on, 'contact', '', null from public.pf_partners p
 where p.last_contact_on is not null
   and not exists (select 1 from public.pf_partner_notes n where n.partner_id = p.id and n.noted_on = p.last_contact_on and n.kind in ('text', 'call', 'meeting', 'email'));

-- ---------- the week's list lives with the other follow-ups ----------
alter table public.pf_partner_tasks
  add column plan text check (plan in ('week', 'check', 'signal', 'email')),  -- empty = added by hand or by a rule
  add column plan_on date,                             -- the Monday it was dealt, or the month of the update
  add column skipped boolean not null default false;   -- "not this week"
create unique index pf_partner_tasks_updates on public.pf_partner_tasks (plan, plan_on) where plan in ('signal', 'email');
-- What the app deals out and takes back by itself isn't something you removed.
drop trigger pf_remember_removed on public.pf_partner_tasks;
create trigger pf_remember_removed before delete on public.pf_partner_tasks for each row when (old.plan is null) execute function public.pf_remember_removed();

-- Everyone in the rhythm, one line per household: monthly givers about every 6 weeks, others about every 3 months.
-- AIMS is the organization, not a partner.
create or replace function public.pf_reach_list()
returns table (hid uuid, partner_id uuid, name text, monthly boolean, last_on date, every_days int)
language sql stable security invoker set search_path = public, pg_temp as $$
  with p as (
    select x.*, coalesce(x.household_id, x.id) as h,
           exists (select 1 from pf_pledges l where l.partner_id = x.id and l.amount_cents > 0
                     and (l.start_date is null or l.start_date <= today_mt()) and (l.end_date is null or l.end_date >= today_mt())) as pledged
      from pf_partners x where x.archived_at is null and upper(trim(x.first_name || ' ' || x.last_name)) <> 'AIMS'
  ), h as (
    select p.h, bool_or(p.pledged) as monthly, max(p.last_contact_on) as last_on, count(*) as people,
           (array_agg(p.id order by (p.phone is null), (p.email is null), p.pledged desc, p.created_at, p.id))[1] as reach
      from p group by p.h
    having not coalesce(bool_or(p.weekly = 'out'), false)
       and (bool_or(p.pledged) or coalesce(bool_or(p.weekly = 'in'), false)
            or exists (select 1 from pf_gifts g where g.partner_id = any (array_agg(p.id)) and g.gift_date > today_mt() - 365))
  )
  select h.h, h.reach,
         case when h.people > 1 then regexp_replace(k.name, '^The ', 'the ') else coalesce(nullif(trim(r.first_name || ' ' || r.last_name), ''), 'someone') end,
         h.monthly, h.last_on, case when h.monthly then 42 else 91 end
    from h join pf_partners r on r.id = h.reach left join pf_households k on k.id = h.h
$$;
grant execute on function public.pf_reach_list() to authenticated;

-- Monthly givers whose gift for the latest finished month didn't come. Only when both AIMS statements for that month are in,
-- and only for people whose gifts do come through AIMS, so a church giver isn't chased by mistake.
create or replace function public.pf_missed_gift()
returns table (hid uuid, last_gift date)
language sql stable security invoker set search_path = public, pg_temp as $$
  with m as (
    select d::date as first from generate_series(date_trunc('month', today_mt()) - interval '3 months', date_trunc('month', today_mt()) - interval '1 month', interval '1 month') d
     where exists (select 1 from pf_support_statements s where s.pay_date - (d + interval '1 month' - interval '1 day')::date between -5 and 1)
       and exists (select 1 from pf_support_statements s where s.pay_date - (d + interval '1 month 14 days')::date between -5 and 1)
     order by 1 desc limit 1
  ), g as (
    select r.hid, x.gift_date, x.statement_id is not null as by_aims
      from pf_reach_list() r join pf_partners p on coalesce(p.household_id, p.id) = r.hid join pf_gifts x on x.partner_id = p.id where r.monthly
  )
  select g.hid, max(g.gift_date) from g, m group by g.hid, m.first
  having max(g.gift_date) < m.first - 3                              -- a gift a few days early still counts for the month
     and (array_agg(g.by_aims order by g.gift_date desc))[1]
     and count(distinct date_trunc('month', g.gift_date)) filter (where g.by_aims and g.gift_date > m.first - 190) >= 2
     and exists (select 1 from pf_pledges l join pf_partners p on p.id = l.partner_id where coalesce(p.household_id, p.id) = g.hid
                   and l.amount_cents > 0 and coalesce(l.start_date, m.first) <= m.first and (l.end_date is null or l.end_date >= today_mt()))
$$;
grant execute on function public.pf_missed_gift() to authenticated;

-- Fill this week's list. Runs whenever Home or Partners opens; the second time in a week it has nothing to add.
-- Anything not done stays and counts toward the number, so it never piles up.
create or replace function public.pf_plan_week() returns int
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  today date := today_mt(); monday date := date_trunc('week', today_mt())::date; mon date := date_trunc('month', today_mt())::date;
  s record; r record; was record; who_member record; have int; n int; j int; k text; turn text; made int := 0; open_id uuid;
begin
  if not is_member() then raise exception 'Not allowed'; end if;
  perform pg_advisory_xact_lock(hashtext('pf_plan_week'));    -- both phones opening at once
  made := pf_run_task_rules();
  select weekly_touches, monthly_update, quarterly_email into s from pf_settings where id = 1;

  -- ----- group updates -----
  update pf_partner_tasks set done_at = now(), skipped = true where done_at is null
     and ((plan = 'signal' and (not s.monthly_update or plan_on < mon)) or (plan = 'email' and (not s.quarterly_email or plan_on < mon - 62)));
  if s.monthly_update and today < mon + 14 then
    insert into pf_partner_tasks (kind, title, due_on, plan, plan_on)
    values ('update', 'Write the ' || trim(to_char(mon, 'Month')) || ' update', mon + ((12 - extract(dow from mon)::int) % 7), 'signal', mon)
    on conflict do nothing;
  end if;
  if s.quarterly_email and extract(month from mon) in (1, 4, 7, 10) and today between mon + 7 and mon + 20 then
    insert into pf_partner_tasks (kind, title, due_on, plan, plan_on) values ('update', 'Write the longer email update', mon + 14, 'email', mon)
    on conflict do nothing;
  end if;

  -- ----- a late gift came in after all: no need to check -----
  update pf_partner_tasks t set done_at = now(), skipped = true
    from pf_partners tp
   where t.plan = 'check' and t.done_at is null and tp.id = t.partner_id
     and exists (select 1 from pf_gifts g join pf_partners p on p.id = g.partner_id
                  where coalesce(p.household_id, p.id) = coalesce(tp.household_id, tp.id) and g.created_at > t.created_at
                    and g.gift_date > coalesce((select max(g2.gift_date) from pf_gifts g2 join pf_partners p2 on p2.id = g2.partner_id
                          where coalesce(p2.household_id, p2.id) = coalesce(tp.household_id, tp.id) and g2.created_at <= t.created_at), '-infinity'));
  -- ----- someone was hidden, or set to be left alone -----
  delete from pf_partner_tasks t using pf_partners tp
   where t.plan in ('week', 'check') and t.done_at is null and tp.id = t.partner_id
     and (tp.archived_at is not null or exists (select 1 from pf_partners p where coalesce(p.household_id, p.id) = coalesce(tp.household_id, tp.id) and p.weekly = 'out'));
  if s.weekly_touches = 0 then return made; end if;

  select count(*), count(*) filter (where assignee = 'Nathan'), count(*) filter (where assignee = 'Janessa') into have, n, j
    from pf_partner_tasks where plan in ('week', 'check') and (done_at is null or plan_on = monday);

  for r in
    select l.*, m.hid is not null as missed
      from pf_reach_list() l left join pf_missed_gift() m on m.hid = l.hid
        -- One check-in for each time the gifts stop.
        and not exists (select 1 from pf_partner_tasks t join pf_partners p on p.id = t.partner_id
                         where t.plan = 'check' and coalesce(p.household_id, p.id) = l.hid and t.created_at::date > m.last_gift)
     where m.hid is not null
        or (coalesce(today - l.last_on, 400) * 2 >= l.every_days                  -- not someone you just talked to
            and not exists (select 1 from pf_partner_tasks t join pf_partners p on p.id = t.partner_id
                             where coalesce(p.household_id, p.id) = l.hid
                               and ((t.done_at is null and (t.plan is not null or t.due_on is null or t.due_on <= today + 14))   -- already on a list
                                    or (t.skipped and t.done_at > now() - interval '14 days'))))
     order by (m.hid is not null) desc, coalesce(today - l.last_on, 400)::numeric / l.every_days desc, l.monthly desc, l.hid
  loop
    if r.missed then
      -- Already on this week's list: that row becomes the check-in.
      update pf_partner_tasks t set plan = 'check', title = 'Check on ' || r.name, created_at = now() from pf_partners p
       where p.id = t.partner_id and coalesce(p.household_id, p.id) = r.hid and t.plan = 'week' and t.done_at is null returning t.id into open_id;
      if found then continue; end if;
    end if;
    exit when have >= s.weekly_touches;

    select p.phone, p.email, lower(coalesce(p.preferred_contact, '')) as pref into who_member from pf_partners p where p.id = r.partner_id;
    select x.kind, x.who into was from pf_partner_notes x join pf_partners p on p.id = x.partner_id
     where coalesce(p.household_id, p.id) = r.hid and x.kind in ('text', 'call', 'meeting', 'email', 'contact') order by x.noted_on desc, x.created_at desc limit 1;
    k := case when who_member.phone is null then case when who_member.email is not null then 'email' else 'text' end
              when who_member.pref = 'email' and who_member.email is not null then 'email'
              when who_member.pref = 'call' then 'call'
              when who_member.pref in ('text', 'signal') then 'text'
              when r.monthly and was.kind = 'text' then 'call'               -- a text, then a call, in turn
              else 'text' end;
    turn := case when n < j then 'Nathan' when j < n then 'Janessa' when was.who = 'Nathan' then 'Janessa' else 'Nathan' end;
    insert into pf_partner_tasks (partner_id, kind, title, due_on, assignee, plan, plan_on)
    values (r.partner_id, k, case when r.missed then 'Check on ' else initcap(k) || ' ' end || r.name, monday + 6, turn, case when r.missed then 'check' else 'week' end, monday);
    have := have + 1; made := made + 1;
    if turn = 'Nathan' then n := n + 1; else j := j + 1; end if;
  end loop;
  return made;
end $$;
grant execute on function public.pf_plan_week() to authenticated;

-- Change how many a week. More are added right away; fewer takes back the ones you've been in touch with most recently.
create or replace function public.pf_set_weekly(p_count int) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
declare monday date := date_trunc('week', today_mt())::date; have int;
begin
  if not is_member() then raise exception 'Not allowed'; end if;
  perform pg_advisory_xact_lock(hashtext('pf_plan_week'));
  update pf_settings set weekly_touches = p_count where id = 1;
  select count(*) into have from pf_partner_tasks where plan in ('week', 'check') and (done_at is null or plan_on = monday);
  delete from pf_partner_tasks where id in (
    select t.id from pf_partner_tasks t join pf_partners p on p.id = t.partner_id
     where t.done_at is null and (t.plan = 'week' or (p_count = 0 and t.plan = 'check'))
     order by p.last_contact_on desc nulls last, t.id limit greatest(have - p_count, 0));
  perform pf_plan_week();
end $$;
grant execute on function public.pf_set_weekly(int) to authenticated;

-- ---------- one tap: "Yes, sent it" ----------
-- Saves it to their history, moves "last in touch", and ticks off whatever it answers.
create or replace function public.pf_log_touch(p_partner uuid, p_kind text, p_who text default null, p_note text default '', p_on date default null, p_task uuid default null) returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare p pf_partners; d date := coalesce(p_on, today_mt()); done uuid[]; nid uuid;
begin
  if p_kind not in ('text', 'call', 'meeting', 'email', 'thank') then raise exception 'Pick how you were in touch'; end if;
  if d > today_mt() then raise exception 'That date hasn''t happened yet'; end if;
  select * into p from pf_partners where id = p_partner for update;
  if not found then raise exception 'Couldn''t find that partner'; end if;
  with t as (
    update pf_partner_tasks k set done_at = now() from pf_partners kp
     where k.done_at is null and kp.id = k.partner_id and coalesce(kp.household_id, kp.id) = coalesce(p.household_id, p.id)
       and (k.id = p_task or (k.plan in ('week', 'check') and d >= k.plan_on)) returning k.id)
  select coalesce(array_agg(id), '{}') into done from t;
  insert into pf_partner_notes (partner_id, noted_on, kind, note, who, contact_before, task_ids)
  values (p.id, d, p_kind, trim(coalesce(p_note, '')), nullif(p_who, ''), p.last_contact_on, done) returning id into nid;
  update pf_partners set last_contact_on = greatest(last_contact_on, d) where id = p.id;
  return nid;
end $$;
grant execute on function public.pf_log_touch(uuid, text, text, text, date, uuid) to authenticated;

create or replace function public.pf_undo_touch(p_note uuid) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
declare x pf_partner_notes;
begin
  select * into x from pf_partner_notes where id = p_note;
  if not found then raise exception 'That was already undone'; end if;
  update pf_partner_tasks set done_at = null where id = any (x.task_ids);
  update pf_partners set last_contact_on = x.contact_before where id = x.partner_id and last_contact_on = x.noted_on;
  delete from pf_partner_notes where id = p_note;
end $$;
grant execute on function public.pf_undo_touch(uuid) to authenticated;

-- ---------- when someone's giving stops ----------
-- Records the last month, and leaves a thank-you (and a small gift, if you like) on the list. They stay in the rhythm.
create or replace function public.pf_giving_stopped(p_pledges uuid[], p_last date, p_thank boolean default true, p_gift boolean default false) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
declare p pf_partners; nm text;
begin
  if p_last is null then raise exception 'Pick a date'; end if;
  update pf_pledges set end_date = p_last where id = any (p_pledges) and (end_date is null or end_date > p_last);
  if not found then raise exception 'That was already ended'; end if;
  select x.* into p from pf_partners x join pf_pledges l on l.partner_id = x.id where l.id = any (p_pledges) order by x.id limit 1;
  nm := coalesce(nullif(p.first_name, ''), p.last_name);
  update pf_partner_tasks k set done_at = now() from pf_partners kp
   where k.plan = 'check' and k.done_at is null and kp.id = k.partner_id and coalesce(kp.household_id, kp.id) = coalesce(p.household_id, p.id);
  if p_thank then insert into pf_partner_tasks (partner_id, kind, title, due_on) values (p.id, 'thank', 'Thank ' || nm || ' for giving', today_mt() + 6); end if;
  if p_gift then insert into pf_partner_tasks (partner_id, kind, title, due_on) values (p.id, 'other', 'Send ' || nm || ' a small gift', today_mt() + 6); end if;
end $$;
grant execute on function public.pf_giving_stopped(uuid[], date, boolean, boolean) to authenticated;

-- Gifts still to thank: every one-time gift, and a monthly partner's first. Home and Partners show the same list.
create or replace function public.pf_gifts_to_thank() returns setof public.pf_gifts
language sql stable security invoker set search_path = public, pg_temp as $$
  select g.* from pf_gifts g where g.thanked_at is null
     and (g.kind = 'one_time' or not exists (select 1 from pf_gifts o where o.partner_id is not distinct from g.partner_id and o.kind = 'monthly' and o.gift_date < g.gift_date))
   order by g.gift_date desc, g.id
$$;
grant execute on function public.pf_gifts_to_thank() to authenticated;

-- ---------- "We moved it" ----------
-- Says the month's savings were moved, so Home stops asking. The money itself is still counted from the bank line.
create table public.pf_savings_moved (
  month date not null,
  fund_id uuid not null references public.pf_funds(id) on delete cascade,
  cents int not null check (cents > 0),
  moved_at timestamptz not null default now(),
  primary key (month, fund_id)
);
alter table public.pf_savings_moved enable row level security;
create policy member_all on public.pf_savings_moved for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.pf_savings_moved to authenticated;
