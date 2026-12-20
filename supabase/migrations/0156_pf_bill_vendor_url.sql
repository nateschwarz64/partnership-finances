-- Bills can note who they're paid to and the website where you pay or manage them. Both optional.
alter table public.pf_bills add column vendor text;
alter table public.pf_bills add column url text;
