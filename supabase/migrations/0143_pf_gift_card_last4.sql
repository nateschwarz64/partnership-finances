-- The last 4 digits of a gift card, to tell two cards from the same store apart. Never the full number or PIN.
alter table public.pf_gift_cards add column last4 text check (last4 ~ '^[0-9]{4}$');
