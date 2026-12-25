create table product_variants (
  id serial primary key,
  product_id integer not null references products (id),
  size_label text not null,
  price_egp integer not null check (price_egp >= 0),
  stock integer not null default 0 check (stock >= 0),
  sort_order integer not null,
  unique (product_id, size_label)
);

alter table sale_lines add column variant_id integer references product_variants (id);
alter table stock_movements add column variant_id integer references product_variants (id);
alter table stock_counts add column variant_id integer references product_variants (id);

insert into products (slug, name_ar, name_en, price_egp, stock, kind, sort_order) values
  ('tarf', 'طرف', 'Tarf', 600, 0, 'perfume', 23),
  ('rabie', 'ربيع', 'Rabie', 700, 0, 'perfume', 24),
  ('sultan', 'سلطان', 'Sultan', 850, 0, 'perfume', 25),
  ('sanad', 'سند', 'Sanad', 850, 0, 'perfume', 26),
  ('hayba', 'هيبة', 'Hayba', 1000, 0, 'perfume', 27);

insert into product_variants (product_id, size_label, price_egp, stock, sort_order)
select p.id, sizes.size_label, sizes.price_egp, 0, sizes.sort_order
from products p
join (
  values
    ('ostura', '3 مل', 65, 1), ('ostura', '10 مل', 168, 2), ('ostura', '20 مل', 310, 3), ('ostura', '30 مل', 470, 4), ('ostura', '50 مل', 800, 5),
    ('entlaq', '3 مل', 65, 1), ('entlaq', '10 مل', 168, 2), ('entlaq', '20 مل', 310, 3), ('entlaq', '30 مل', 470, 4), ('entlaq', '50 مل', 800, 5),
    ('entlaq-oud', '3 مل', 69, 1), ('entlaq-oud', '10 مل', 179, 2), ('entlaq-oud', '20 مل', 329, 3), ('entlaq-oud', '30 مل', 499, 4), ('entlaq-oud', '50 مل', 850, 5),
    ('tajaly', '3 مل', 61, 1), ('tajaly', '10 مل', 158, 2), ('tajaly', '20 مل', 290, 3), ('tajaly', '30 مل', 440, 4), ('tajaly', '50 مل', 750, 5),
    ('tarf', '3 مل', 49, 1), ('tarf', '10 مل', 126, 2), ('tarf', '20 مل', 232, 3), ('tarf', '30 مل', 352, 4), ('tarf', '50 مل', 600, 5),
    ('def', '3 مل', 77, 1), ('def', '10 مل', 200, 2), ('def', '20 مل', 368, 3), ('def', '30 مل', 558, 4), ('def', '50 مل', 950, 5),
    ('dalal', '3 مل', 65, 1), ('dalal', '10 مل', 168, 2), ('dalal', '20 مل', 310, 3), ('dalal', '30 مل', 470, 4), ('dalal', '50 مل', 800, 5),
    ('rabie', '3 مل', 57, 1), ('rabie', '10 مل', 147, 2), ('rabie', '20 مل', 271, 3), ('rabie', '30 مل', 411, 4), ('rabie', '50 مل', 700, 5),
    ('rahhal', '3 مل', 73, 1), ('rahhal', '10 مل', 190, 2), ('rahhal', '20 مل', 348, 3), ('rahhal', '30 مل', 528, 4), ('rahhal', '50 مل', 900, 5),
    ('sultan', '3 مل', 69, 1), ('sultan', '10 مل', 179, 2), ('sultan', '20 مل', 329, 3), ('sultan', '30 مل', 499, 4), ('sultan', '50 مل', 850, 5),
    ('sanad', '3 مل', 69, 1), ('sanad', '10 مل', 179, 2), ('sanad', '20 مل', 329, 3), ('sanad', '30 مل', 499, 4), ('sanad', '50 مل', 850, 5),
    ('shaghaf', '3 مل', 65, 1), ('shaghaf', '10 مل', 168, 2), ('shaghaf', '20 مل', 310, 3), ('shaghaf', '30 مل', 470, 4), ('shaghaf', '50 مل', 800, 5),
    ('fares-al-zel', '3 مل', 49, 1), ('fares-al-zel', '10 مل', 126, 2), ('fares-al-zel', '20 مل', 232, 3), ('fares-al-zel', '30 مل', 352, 4), ('fares-al-zel', '50 مل', 600, 5),
    ('leqaa', '3 مل', 69, 1), ('leqaa', '10 مل', 179, 2), ('leqaa', '20 مل', 329, 3), ('leqaa', '30 مل', 499, 4), ('leqaa', '50 مل', 850, 5),
    ('mutafarred', '3 مل', 73, 1), ('mutafarred', '10 مل', 190, 2), ('mutafarred', '20 مل', 348, 3), ('mutafarred', '30 مل', 528, 4), ('mutafarred', '50 مل', 900, 5),
    ('mashreqy', '3 مل', 73, 1), ('mashreqy', '10 مل', 190, 2), ('mashreqy', '20 مل', 348, 3), ('mashreqy', '30 مل', 528, 4), ('mashreqy', '50 مل', 900, 5),
    ('mahraja', '3 مل', 77, 1), ('mahraja', '10 مل', 200, 2), ('mahraja', '20 مل', 368, 3), ('mahraja', '30 مل', 558, 4), ('mahraja', '50 مل', 950, 5),
    ('naseem', '3 مل', 61, 1), ('naseem', '10 مل', 158, 2), ('naseem', '20 مل', 290, 3), ('naseem', '30 مل', 440, 4), ('naseem', '50 مل', 750, 5),
    ('hayba', '3 مل', 81, 1), ('hayba', '10 مل', 211, 2), ('hayba', '20 مل', 387, 3), ('hayba', '30 مل', 587, 4), ('hayba', '50 مل', 1000, 5),
    ('lailty', '3 مل', 53, 1), ('lailty', '10 مل', 137, 2), ('lailty', '20 مل', 252, 3), ('lailty', '30 مل', 382, 4), ('lailty', '50 مل', 650, 5),
    ('falaky', '3 مل', 69, 1), ('falaky', '10 مل', 179, 2), ('falaky', '20 مل', 329, 3), ('falaky', '30 مل', 499, 4), ('falaky', '50 مل', 850, 5),
    ('abu-dhabi', '3 مل', 65, 1), ('abu-dhabi', '10 مل', 168, 2), ('abu-dhabi', '20 مل', 310, 3), ('abu-dhabi', '30 مل', 470, 4), ('abu-dhabi', '50 مل', 800, 5),
    ('esheq', '3 مل', 81, 1), ('esheq', '10 مل', 211, 2), ('esheq', '20 مل', 387, 3), ('esheq', '30 مل', 587, 4), ('esheq', '50 مل', 1000, 5),
    ('ewiessy', '3 مل', 65, 1), ('ewiessy', '10 مل', 168, 2), ('ewiessy', '20 مل', 310, 3), ('ewiessy', '30 مل', 470, 4), ('ewiessy', '50 مل', 800, 5),
    ('watehq', '3 مل', 77, 1), ('watehq', '10 مل', 200, 2), ('watehq', '20 مل', 368, 3), ('watehq', '30 مل', 558, 4), ('watehq', '50 مل', 950, 5),
    ('morouj', '3 مل', 49, 1), ('morouj', '10 مل', 126, 2), ('morouj', '20 مل', 232, 3), ('morouj', '30 مل', 352, 4), ('morouj', '50 مل', 600, 5)
) as sizes(slug, size_label, price_egp, sort_order) on sizes.slug = p.slug;

insert into product_variants (product_id, size_label, price_egp, stock, sort_order)
select p.id, oils.size_label, oils.price_egp, 0, oils.sort_order
from products p
join (
  values
    ('shaghaf', 'زيت 5 مل', 175, 6), ('shaghaf', 'زيت 10 مل', 320, 7), ('shaghaf', 'زيت 15 مل', 450, 8), ('shaghaf', 'زيت 20 مل', 560, 9),
    ('tarf', 'زيت 5 مل', 175, 6), ('tarf', 'زيت 10 مل', 320, 7), ('tarf', 'زيت 15 مل', 450, 8), ('tarf', 'زيت 20 مل', 560, 9),
    ('abu-dhabi', 'زيت 5 مل', 175, 6), ('abu-dhabi', 'زيت 10 مل', 320, 7), ('abu-dhabi', 'زيت 15 مل', 450, 8), ('abu-dhabi', 'زيت 20 مل', 560, 9),
    ('entlaq-oud', 'زيت 5 مل', 175, 6), ('entlaq-oud', 'زيت 10 مل', 320, 7), ('entlaq-oud', 'زيت 15 مل', 450, 8), ('entlaq-oud', 'زيت 20 مل', 560, 9)
) as oils(slug, size_label, price_egp, sort_order) on oils.slug = p.slug;

insert into product_variants (product_id, size_label, price_egp, stock, sort_order)
select p.id, 'قطعة', p.price_egp, p.stock, 1
from products p
where not exists (select 1 from product_variants v where v.product_id = p.id);

update products p
set stock = coalesce((select sum(v.stock) from product_variants v where v.product_id = p.id), 0),
    price_egp = coalesce((select min(v.price_egp) from product_variants v where v.product_id = p.id), p.price_egp);

alter table event_settings add column sizes_counted boolean not null default false;
