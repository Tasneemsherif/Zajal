create table access_guard (
  id integer primary key check (id = 1)
);

insert into access_guard (id) values (1);

create table access_attempts (
  client_key text primary key,
  failed_count integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
