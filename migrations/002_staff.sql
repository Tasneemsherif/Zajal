create table staff (
  id serial primary key,
  email text unique,
  viewer_sub text unique,
  role text not null check (role in ('owner', 'cashier')),
  created_at timestamptz not null default now(),
  check (email is not null or viewer_sub is not null)
);

create unique index staff_one_owner_idx on staff (role) where role = 'owner';
