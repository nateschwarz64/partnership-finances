-- Some gift cards we just have (old ones, no idea who gave them): the giver can be left empty.
-- Those never need a thank-you.
alter table public.pf_gift_cards alter column giver drop not null;
