-- What kind of place a gift card is for (restaurant, coffee, grocery, online...), so the lists can be grouped.
-- Empty means the app guesses from the store name.
alter table public.pf_gift_cards add column kind text;
