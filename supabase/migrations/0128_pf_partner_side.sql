-- Partner side: thank-yous for gifts, and follow-ups (thank, text, call, meet) for either of us.
alter table public.pf_gifts add column thanked_at timestamptz;
-- Gifts from before this screen existed were thanked in the old app.
update public.pf_gifts set thanked_at = now() where gift_date < date '2026-12-01';

create table public.pf_partner_tasks (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid references public.pf_partners(id) on delete cascade,
  kind text not null default 'other' check (kind in ('thank','text','call','meet','email','pray','update','other')),
  title text not null check (length(trim(title)) > 0),
  due_on date,
  assignee text,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index pf_partner_tasks_open on public.pf_partner_tasks (due_on) where done_at is null;
alter table public.pf_partner_tasks enable row level security;
create policy member_all on public.pf_partner_tasks for all to authenticated using (public.is_member()) with check (public.is_member());
grant select, insert, update, delete on public.pf_partner_tasks to authenticated;
