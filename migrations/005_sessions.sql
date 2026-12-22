create table till_sessions (
  token_hash text primary key,
  kind text not null check (kind in ('till', 'admin')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index till_sessions_expires_at_idx on till_sessions (expires_at);
