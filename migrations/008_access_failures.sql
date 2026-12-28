create table access_failures (
  id bigserial primary key,
  scope text not null check (scope in ('till', 'admin')),
  created_at timestamptz not null default now()
);

create index access_failures_scope_created_at_idx on access_failures (scope, created_at);

drop table access_guard;
