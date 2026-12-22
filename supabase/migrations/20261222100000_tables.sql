-- MFV platform: tables.
-- Identities and password hashes live in auth.users (Supabase Auth). Nothing here stores a password.

create schema if not exists private;  -- helpers; not exposed through the API

create type public.account_status  as enum ('active', 'suspended', 'banned');
create type public.staff_role      as enum ('super_admin', 'admin', 'support', 'analyst');
create type public.transfer_method as enum ('direct', 'link');
create type public.transfer_status as enum ('uploading', 'ready', 'completed', 'expired', 'revoked', 'cancelled', 'failed');
create type public.support_status  as enum ('open', 'pending', 'resolved', 'closed');
create type public.priority_level  as enum ('low', 'normal', 'high', 'urgent');
create type public.email_status    as enum ('queued', 'sending', 'sent', 'failed');

-- ---------- Users ----------
create table public.profiles (
  id            uuid primary key references auth.users on delete cascade,
  display_name  text check (char_length(display_name) <= 80),
  avatar_path   text check (char_length(avatar_path) <= 200),
  status        public.account_status not null default 'active',
  status_reason text check (char_length(status_reason) <= 500),
  status_until  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (status_until is null or status = 'suspended')
);
create index profiles_status_idx on public.profiles (status) where status <> 'active';
create index profiles_created_idx on public.profiles (created_at desc);

create table public.user_preferences (
  user_id              uuid primary key references auth.users on delete cascade,
  theme                text not null default 'system' check (theme in ('system', 'light', 'dark')),
  language             text not null default 'en' check (language ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  default_expiry_hours int  not null default 24 check (default_expiry_hours between 1 and 168),
  updated_at           timestamptz not null default now()
);

create table public.user_settings (
  user_id             uuid primary key references auth.users on delete cascade,
  save_history        boolean not null default true,
  save_file_names     boolean not null default false,
  email_security      boolean not null default true,
  email_announcements boolean not null default false,
  updated_at          timestamptz not null default now()
);

create table public.user_activity (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users on delete cascade,
  action     text not null check (action ~ '^[a-z_.]{1,60}$'),
  details    jsonb not null default '{}' check (jsonb_typeof(details) = 'object' and length(details::text) <= 4000),
  created_at timestamptz not null default now()
);
create index user_activity_user_idx on public.user_activity (user_id, created_at desc);
create index user_activity_created_idx on public.user_activity (created_at);

-- ---------- Product ----------
create table public.conversion_history (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  tool       text not null check (tool ~ '^[a-z0-9-]{1,60}$'),
  file_count int not null check (file_count between 1 and 1000),
  bytes_in   bigint not null default 0 check (bytes_in >= 0),
  bytes_out  bigint not null default 0 check (bytes_out >= 0),
  status     text not null default 'completed' check (status in ('completed', 'failed')),
  file_names jsonb check (jsonb_typeof(file_names) = 'array' and length(file_names::text) <= 8000),
  created_at timestamptz not null default now()
);
create index conversion_history_user_idx on public.conversion_history (user_id, created_at desc);
create index conversion_history_created_idx on public.conversion_history (created_at);

create table public.transfer_sessions (
  id               text primary key check (id ~ '^[A-Za-z0-9_-]{22}$'),
  owner_id         uuid references auth.users on delete cascade,  -- null for guests
  method           public.transfer_method not null,
  status           public.transfer_status not null default 'uploading',
  code_hash        text check (code_hash ~ '^[0-9a-f]{64}$'),
  owner_token_hash text check (owner_token_hash ~ '^[0-9a-f]{64}$'),
  file_count       int not null check (file_count between 1 and 1000),
  total_bytes      bigint not null check (total_bytes >= 0),
  downloads        int not null default 0 check (downloads >= 0),
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  ended_at         timestamptz,
  check (expires_at > created_at)
);
create unique index transfer_live_code_idx on public.transfer_sessions (code_hash) where status in ('uploading', 'ready');
create index transfer_owner_idx on public.transfer_sessions (owner_id, created_at desc);
create index transfer_live_expiry_idx on public.transfer_sessions (expires_at) where status in ('uploading', 'ready');
create index transfer_created_idx on public.transfer_sessions (created_at desc);

create table public.transfer_files (
  transfer_id text not null references public.transfer_sessions on delete cascade,
  fid         text not null check (fid ~ '^[A-Za-z0-9_-]{1,32}$'),
  name        text not null check (char_length(name) between 1 and 255),
  size        bigint not null check (size >= 0),
  mime        text not null default 'application/octet-stream' check (char_length(mime) <= 200),
  storage_key text unique,
  primary key (transfer_id, fid)
);

create table public.notifications (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users on delete cascade,
  kind       text not null check (kind in ('security', 'account', 'transfer', 'support', 'announcement')),
  title      text not null check (char_length(title) between 1 and 140),
  body       text check (char_length(body) <= 2000),
  link       text check (link ~ '^#/' and char_length(link) <= 300),  -- pages of this site only
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;

create table public.support_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users on delete cascade,
  email       text check (char_length(email) <= 320),
  subject     text not null check (char_length(subject) between 3 and 200),
  status      public.support_status not null default 'open',
  priority    public.priority_level not null default 'normal',
  assigned_to uuid references auth.users on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (user_id is not null or email is not null)
);
create index support_queue_idx on public.support_requests (status, priority, created_at);
create index support_user_idx on public.support_requests (user_id, created_at desc);
create index support_assigned_idx on public.support_requests (assigned_to);

create table public.support_messages (
  id         bigint generated always as identity primary key,
  request_id uuid not null references public.support_requests on delete cascade,
  author_id  uuid references auth.users on delete set null,
  internal   boolean not null default false,  -- staff notes the user never sees
  body       text not null check (char_length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index support_messages_request_idx on public.support_messages (request_id, created_at);
create index support_messages_author_idx on public.support_messages (author_id);

create table public.usage_daily (
  day    date not null,
  metric text not null check (metric ~ '^[a-z_]{1,60}$'),
  tool   text not null default '' check (tool ~ '^[a-z0-9-]{0,60}$'),
  count  bigint not null default 0,
  primary key (day, metric, tool)
);

-- ---------- Administration and security ----------
create table public.admin_members (
  user_id     uuid primary key references auth.users on delete cascade,
  role        public.staff_role not null,
  granted_by  uuid references auth.users on delete set null,
  disabled_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index admin_members_granted_idx on public.admin_members (granted_by);

create table public.role_permissions (
  role       public.staff_role not null,
  permission text not null,
  primary key (role, permission)
);

-- actor_id and target_id are plain values, so entries survive when an account is deleted.
create table public.admin_activity_logs (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  actor_role  public.staff_role,
  action      text not null check (action ~ '^[a-z_.]{1,60}$'),
  target_type text not null,
  target_id   text,
  before      jsonb,
  after       jsonb,
  reason      text check (char_length(reason) <= 500),
  created_at  timestamptz not null default now()
);
create index admin_logs_created_idx on public.admin_activity_logs (created_at desc);
create index admin_logs_actor_idx on public.admin_activity_logs (actor_id, created_at desc);
create index admin_logs_target_idx on public.admin_activity_logs (target_type, target_id, created_at desc);

create table public.platform_settings (
  key         text primary key check (key ~ '^[a-z_.]{1,60}$'),
  value       jsonb not null check (length(value::text) <= 4000),
  is_public   boolean not null default false,
  description text not null default '',
  updated_by  uuid references auth.users on delete set null,
  updated_at  timestamptz not null default now()
);
create index platform_settings_updated_by_idx on public.platform_settings (updated_by);

create table public.security_events (
  id         bigint generated always as identity primary key,
  user_id    uuid references auth.users on delete set null,
  kind       text not null check (kind ~ '^[a-z_.]{1,60}$'),
  severity   text not null default 'info' check (severity in ('info', 'warning', 'critical')),
  ip_hash    text check (char_length(ip_hash) <= 64),
  details    jsonb not null default '{}' check (length(details::text) <= 4000),
  created_at timestamptz not null default now()
);
create index security_events_created_idx on public.security_events (created_at desc);
create index security_events_user_idx on public.security_events (user_id, created_at desc);

create table public.rate_limits (
  bucket       text not null check (char_length(bucket) <= 200),
  window_start timestamptz not null,
  expires_at   timestamptz not null,
  hits         int not null default 0,
  primary key (bucket, window_start)
);
create index rate_limits_expiry_idx on public.rate_limits (expires_at);

create table public.email_outbox (
  id         bigint generated always as identity primary key,
  to_user    uuid references auth.users on delete cascade,
  to_email   text check (char_length(to_email) <= 320),
  template   text not null check (template ~ '^[a-z_]{1,60}$'),
  payload    jsonb not null default '{}',
  priority   int not null default 5 check (priority between 1 and 9),  -- 1 is sent first
  status     public.email_status not null default 'queued',
  attempts   int not null default 0,
  last_error text,
  send_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  check (to_user is not null or to_email is not null)
);
create index email_outbox_queue_idx on public.email_outbox (priority, send_after) where status = 'queued';
create index email_outbox_user_idx on public.email_outbox (to_user);
