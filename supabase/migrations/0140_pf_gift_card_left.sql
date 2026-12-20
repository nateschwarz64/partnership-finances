-- What's left on a gift card after using part of it. Empty means nothing spent yet (the full amount).
alter table public.pf_gift_cards add column left_cents int check (left_cents >= 0);
