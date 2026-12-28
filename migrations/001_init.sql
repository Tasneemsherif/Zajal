create table products (
  id serial primary key,
  slug text not null unique,
  name_ar text not null,
  name_en text not null,
  price_egp integer not null check (price_egp >= 0),
  stock integer not null default 0 check (stock >= 0),
  kind text not null check (kind in ('perfume', 'addon')),
  sort_order integer not null
);

create table event_settings (
  id integer primary key check (id = 1),
  opening_cash_egp integer not null default 0 check (opening_cash_egp >= 0),
  stock_opened boolean not null default false,
  prices_confirmed boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into event_settings (id) values (1);

create table sales (
  id serial primary key,
  request_id text not null unique,
  cashier_label text not null,
  viewer_sub text not null,
  payment_method text not null check (payment_method in ('cash', 'instapay', 'card')),
  total_egp integer not null check (total_egp >= 0),
  status text not null check (status in ('paid', 'returned')),
  created_at timestamptz not null default now(),
  returned_at timestamptz
);

create table sale_lines (
  id serial primary key,
  sale_id integer not null references sales (id),
  product_id integer not null references products (id),
  qty integer not null check (qty > 0),
  unit_price_egp integer not null check (unit_price_egp >= 0),
  line_total_egp integer not null check (line_total_egp >= 0)
);

create table stock_movements (
  id serial primary key,
  product_id integer not null references products (id),
  delta integer not null,
  reason text not null check (reason in ('opening', 'sale', 'return', 'adjust')),
  sale_id integer references sales (id),
  note text not null default '',
  actor_label text not null,
  created_at timestamptz not null default now()
);

create table cash_counts (
  id serial primary key,
  counted_cash_egp integer not null check (counted_cash_egp >= 0),
  expected_cash_egp integer not null,
  note text not null default '',
  actor_label text not null,
  created_at timestamptz not null default now()
);

create table stock_counts (
  id serial primary key,
  product_id integer not null references products (id),
  counted_qty integer not null check (counted_qty >= 0),
  system_qty integer not null,
  actor_label text not null,
  created_at timestamptz not null default now()
);

create index sale_lines_sale_id_idx on sale_lines (sale_id);
create index stock_movements_product_id_idx on stock_movements (product_id);
create index sales_created_at_idx on sales (created_at desc);

insert into products (slug, name_ar, name_en, price_egp, stock, kind, sort_order) values
  ('tajaly', 'تَجَلّي', 'Tajaly', 675, 0, 'perfume', 1),
  ('lailty', 'لَيْلَتي', 'Lailty', 585, 0, 'perfume', 2),
  ('falaky', 'فَلَكِي', 'Falaky', 765, 0, 'perfume', 3),
  ('abu-dhabi', 'أبُو ظَبي', 'Abu Dhabi', 720, 0, 'perfume', 4),
  ('ostura', 'أسطُورة', 'Ostura', 720, 0, 'perfume', 5),
  ('dalal', 'دَلال', 'Dalal', 720, 0, 'perfume', 6),
  ('shaghaf', 'شَغَف', 'Shaghaf', 720, 0, 'perfume', 7),
  ('naseem', 'نَسيم', 'Naseem', 675, 0, 'perfume', 8),
  ('mutafarred', 'مُتفرِّد', 'Mutafarred', 810, 0, 'perfume', 9),
  ('fares-al-zel', 'فارس الظل', 'Fares Al Zel', 540, 0, 'perfume', 10),
  ('entlaq', 'انطلِاق', 'Entlaq', 720, 0, 'perfume', 11),
  ('entlaq-oud', 'انطِلاق (عود)', 'Entlaq Oud', 765, 0, 'perfume', 12),
  ('rahhal', 'رَحّال', 'Rahhal', 810, 0, 'perfume', 13),
  ('mahraja', 'مهرّاجا', 'Maharaja', 855, 0, 'perfume', 14),
  ('def', 'دِفء', 'Def', 855, 0, 'perfume', 15),
  ('leqaa', 'لِقاء', 'Leqaa', 765, 0, 'perfume', 16),
  ('watehq', 'وَاثق', 'Watehq', 855, 0, 'perfume', 17),
  ('ewiessy', 'عُويسي', 'Ewiessy', 720, 0, 'perfume', 18),
  ('morouj', 'مُروج', 'Morouj', 540, 0, 'perfume', 19),
  ('esheq', 'عِشق', 'Esheq', 900, 0, 'perfume', 20),
  ('mashreqy', 'مَشرقي', 'Mashreqy', 810, 0, 'perfume', 21),
  ('gift-wrap', 'تغليف هدية', 'Gift wrap', 70, 0, 'addon', 22);
