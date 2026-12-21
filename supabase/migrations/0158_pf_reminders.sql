-- Reminders for things that come around on a date, not through the bank: renewing Medicaid each year,
-- insurance before it auto-renews, and so on (Nate, Dec 21). Each shows on Home a set number of days before
-- it's due. Marking one done moves a repeating reminder to its next date; a one-time reminder is put away.
create table public.pf_reminders (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  note text,
  url text,
  due_on date not null,
  heads_up_days int not null default 30 check (heads_up_days between 0 and 365),
  repeat_months int check (repeat_months between 1 and 120),   -- null = one time; 12 = every year
  done_on date,                                                -- set when a one-time reminder is finished
  last_done_on date,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index pf_reminders_due on public.pf_reminders (due_on) where done_on is null;
alter table public.pf_reminders enable row level security;
create policy member_all on public.pf_reminders for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.pf_reminders to authenticated;

-- Done: a repeating reminder moves to its next date after today; a one-time one is put away.
create or replace function public.pf_reminder_done(p_id uuid) returns public.pf_reminders
language plpgsql security invoker set search_path = public, pg_temp as $$
declare r public.pf_reminders; today date := public.today_mt();
begin
  select * into r from public.pf_reminders where id = p_id for update;
  if not found then raise exception 'That reminder is gone'; end if;
  if r.repeat_months is null then
    update public.pf_reminders set done_on = today, last_done_on = today where id = p_id returning * into r;
  else
    loop
      r.due_on := (r.due_on + make_interval(months => r.repeat_months))::date;
      exit when r.due_on > today;
    end loop;
    update public.pf_reminders set due_on = r.due_on, last_done_on = today where id = p_id returning * into r;
  end if;
  return r;
end $$;
grant execute on function public.pf_reminder_done(uuid) to authenticated;
