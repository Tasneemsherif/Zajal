create table access_lock (
  id integer primary key check (id = 1),
  salt text not null,
  code_hash text not null,
  updated_at timestamptz not null default now()
);
