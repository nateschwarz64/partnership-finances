-- A bill can be broken into parts (a mortgage: principal & interest, property taxes, insurance).
-- When it has parts, the bill amount is their total, so an escrow change only means updating one part.
alter table public.pf_bills add column parts jsonb not null default '[]' check (jsonb_typeof(parts) = 'array');

create or replace function public.pf_bill_parts_total() returns trigger language plpgsql set search_path = public as $$
begin
  if jsonb_array_length(new.parts) > 0 then
    new.amount_cents := (select coalesce(sum((p->>'amount_cents')::int), 0) from jsonb_array_elements(new.parts) p);
  end if;
  return new;
end $$;
create trigger pf_bills_parts_total before insert or update of parts, amount_cents on public.pf_bills
  for each row execute function public.pf_bill_parts_total();
