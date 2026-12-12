-- Starting funds (same as Home Base) and the three bank accounts. Applied 2026-12-12.
insert into public.pf_funds (slug, name, kind, carry_over, color, icon, sort) values
('food','Food','spending',false,'#E8833A','🍎',1),('house','Housing','spending',false,'#5B8DEF','🏠',2),
('trans','Transportation','spending',false,'#3FB6A8','🚗',3),('give','Giving','spending',true,'#E25C8A','💝',4),
('fun','Fun','spending',false,'#F2C14E','🎉',5),('shop','Shopping','spending',false,'#9B6BD6','🛍️',6),
('health','Health','spending',false,'#4CAF7A','🩺',7),('insur','Insurance / Tax','spending',false,'#7A8899','🛡️',8),
('save','Savings / Investments','spending',false,'#2E9E6A','🐷',9),('travel','Travel','spending',false,'#3A9AD9','✈️',10),
('baby','Baby','spending',false,'#F28FB1','🍼',11),('misc','Misc','spending',false,'#A3A3A3','📦',12),
('income','Money in','income',false,'#2E9E6A','💵',90),('transfer','Not counted (transfers, card payments)','transfer',false,'#9AA0A6','🔁',99)
on conflict (slug) do nothing;
insert into public.pf_accounts (name, kind, sort) values ('Chase card','card',1),('Schwab checking','checking',2),('BluPeak checking','checking',3)
on conflict (name) do nothing;
