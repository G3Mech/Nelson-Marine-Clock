-- Only for a server the pages talk to directly. Safe to run again.
create table if not exists passcode (role text primary key, salt text not null, hash text not null, made_at timestamptz not null default now(), check (role in ('crew', 'office')));
create table if not exists device (     -- one row per phone, tablet or computer that was let in
  id serial primary key, hash text not null unique, role text not null, kind text, last_person text,
  made_at timestamptz not null default now(), seen_at timestamptz not null default now(), off_at timestamptz
);
create table if not exists answer (op_id text primary key, at timestamptz not null, result jsonb not null);  -- a change sent twice gets its first answer, for good
create table if not exists refused (    -- nothing a phone sends is thrown out: what couldn't be used waits here
  id bigserial primary key, at timestamptz not null, device_id int references device, person text, action text, op_id text, error text not null, body jsonb not null, cleared_at timestamptz
);
