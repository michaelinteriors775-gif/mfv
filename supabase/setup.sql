-- MFV: complete database setup for an EMPTY Supabase project. Made by build-setup.sh; do not edit.
-- Paste all of it into SQL Editor > New query, then press Run. It runs as one step: if anything fails, nothing is changed.
begin;
do $$ begin if to_regclass('public.profiles') is not null then raise exception 'MFV is already set up in this project. Nothing was changed.'; end if; end $$;

-- ===== 20261222100000_tables.sql =====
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

-- ===== 20261222100100_rules.sql =====
-- MFV platform: permission data, helper functions and triggers.

insert into public.role_permissions (role, permission)
select r::public.staff_role, p from (values
  ('super_admin', array['analytics.read','users.read','users.suspend','users.ban','users.delete','transfers.read','transfers.revoke','support.manage','notifications.send','security.read','audit.read','staff.read','settings.read','settings.write','staff.manage']),
  ('admin',       array['analytics.read','users.read','users.suspend','users.ban','users.delete','transfers.read','transfers.revoke','support.manage','notifications.send','security.read','audit.read','staff.read','settings.read']),
  ('support',     array['analytics.read','users.read','transfers.read','support.manage']),
  ('analyst',     array['analytics.read'])
) v(r, ps), unnest(ps) p;

insert into public.platform_settings (key, value, is_public, description) values
  ('signups_enabled',       'true',  true,  'Allow new accounts'),
  ('maintenance_message',   '""',    true,  'Shown at the top of the site when not empty'),
  ('transfer_max_mb',       '100',   true,  'Largest cloud link, in MB'),
  ('transfer_max_files',    '20',    true,  'Most files in one cloud link'),
  ('transfer_expiry_hours', '[1,24]',true,  'Expiry choices for cloud links, in hours'),
  ('transfer_max_downloads','50',    false, 'Downloads allowed per cloud link'),
  ('transfer_per_hour',     '10',    false, 'Cloud links per visitor per hour'),
  ('storage_cap_gb',        '8',     false, 'New cloud links are refused above this total');

-- ---------- Checks used by the access policies ----------
create function private.is_active(uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = uid
    and (p.status = 'active' or (p.status = 'suspended' and p.status_until <= now())));
$$;

-- Staff need an enabled role that has the permission, an active account, and a two-step sign-in.
-- This reads the tables each time, so removing a role works immediately.
create function private.staff_can(perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2' and private.is_active(auth.uid()) and exists (
    select 1 from public.admin_members m join public.role_permissions rp on rp.role = m.role
    where m.user_id = auth.uid() and m.disabled_at is null and rp.permission = perm);
$$;

create function private.may_save_history(with_names boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_settings s where s.user_id = auth.uid() and s.save_history and (s.save_file_names or not with_names));
$$;

-- ---------- Triggers ----------
create function private.touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger touch before update on public.profiles          for each row execute function private.touch();
create trigger touch before update on public.user_preferences  for each row execute function private.touch();
create trigger touch before update on public.user_settings     for each row execute function private.touch();
create trigger touch before update on public.support_requests  for each row execute function private.touch();
create trigger touch before update on public.admin_members     for each row execute function private.touch();
create trigger touch before update on public.platform_settings for each row execute function private.touch();

create function private.on_user_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, nullif(left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), 80), ''));
  insert into public.user_preferences (user_id) values (new.id);
  insert into public.user_settings (user_id) values (new.id);
  insert into public.user_activity (user_id, action) values (new.id, 'account.created');
  return new;
end $$;
create trigger mfv_user_created after insert on auth.users for each row execute function private.on_user_created();

-- Nobody changes their own role, and one enabled Super Admin always remains.
-- Being a trigger, this also covers account deletion and changes made with the server key.
create function private.guard_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid := case when tg_op = 'INSERT' then new.user_id else old.user_id end;
begin
  if auth.uid() is not null and auth.uid() = target then
    raise exception 'You cannot change your own staff access' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.user_id <> old.user_id then
    raise exception 'A staff record cannot be moved to another account' using errcode = '42501';
  end if;
  if tg_op <> 'INSERT' and old.role = 'super_admin' and old.disabled_at is null
     and (tg_op = 'DELETE' or new.role <> 'super_admin' or new.disabled_at is not null) then
    perform pg_advisory_xact_lock(hashtext('mfv.super_admin'));  -- two demotions cannot pass each other
    if not exists (select 1 from public.admin_members m where m.role = 'super_admin' and m.disabled_at is null and m.user_id <> old.user_id) then
      raise exception 'The last Super Admin cannot be removed' using errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger guard_staff before insert or update or delete on public.admin_members for each row execute function private.guard_staff();

-- The audit log is add-only. Entries can be removed only once they are past the 24-month retention.
create function private.guard_audit() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then  -- separate check: OLD does not exist when truncating
    if old.created_at < now() - interval '24 months' then return old; end if;
  end if;
  raise exception 'The audit log cannot be changed' using errcode = '42501';
end $$;
create trigger guard_audit before update or delete on public.admin_activity_logs for each row execute function private.guard_audit();
create trigger guard_audit_truncate before truncate on public.admin_activity_logs for each statement execute function private.guard_audit();

-- ---------- Rate limiting and counters (server only) ----------
create function public.consume_rate_limit(p_bucket text, p_max int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds); n int;
begin
  insert into public.rate_limits as r (bucket, window_start, expires_at, hits)
  values (p_bucket, w, w + make_interval(secs => p_window_seconds), 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1
  returning hits into n;
  return n <= p_max;
end $$;

create function public.track_usage(p_metric text, p_tool text default '', p_count bigint default 1) returns void
language sql security definer set search_path = '' as $$
  insert into public.usage_daily as u (day, metric, tool, count) values ((now() at time zone 'utc')::date, p_metric, p_tool, p_count)
  on conflict (day, metric, tool) do update set count = u.count + excluded.count;
$$;

create function private.limit_history() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.created_at := now();
  if not public.consume_rate_limit('history:' || new.user_id, 300, 3600) then
    raise exception 'Too many history entries, try again later' using errcode = '54000';
  end if;
  return new;
end $$;
create trigger limit_history before insert on public.conversion_history for each row execute function private.limit_history();

-- Removes records past their retention period. Called daily by the scheduled job (Phase 4).
create function public.purge_old_records() returns void
language sql security definer set search_path = '' as $$
  delete from public.rate_limits         where expires_at < now();
  delete from public.user_activity       where created_at < now() - interval '90 days';
  delete from public.notifications       where created_at < now() - interval '90 days';
  delete from public.transfer_sessions   where created_at < now() - interval '90 days' and status not in ('uploading', 'ready');
  delete from public.email_outbox        where created_at < now() - interval '30 days' and status in ('sent', 'failed');
  delete from public.conversion_history  where created_at < now() - interval '12 months';
  delete from public.security_events     where created_at < now() - interval '12 months';
  delete from public.admin_activity_logs where created_at < now() - interval '24 months';
$$;

-- ===== 20261222100200_admin_functions.sql =====
-- MFV platform: staff actions.
-- Each one checks the caller's permission, makes the change and writes the audit entry in one transaction.

create function private.require_staff(perm text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.staff_can(perm) then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;

create function private.require_reason(reason text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if reason is null or char_length(trim(reason)) not between 5 and 500 then
    raise exception 'Give a reason of 5 to 500 characters' using errcode = '22023';
  end if;
  return trim(reason);
end $$;

create function private.audit(p_action text, p_type text, p_target text, p_before jsonb, p_after jsonb, p_reason text) returns void
language sql security definer set search_path = '' as $$
  insert into public.admin_activity_logs (actor_id, actor_role, action, target_type, target_id, before, after, reason)
  values (auth.uid(), (select role from public.admin_members where user_id = auth.uid()), p_action, p_type, p_target, p_before, p_after, p_reason);
$$;

-- Suspend, ban or restore an account.
create function public.admin_set_user_status(p_user uuid, p_status public.account_status, p_reason text, p_until timestamptz default null) returns void
language plpgsql security definer set search_path = '' as $$
declare old public.profiles; why text;
begin
  perform private.require_staff('users.suspend');
  select * into old from public.profiles where id = p_user for update;
  if p_status = 'banned' or old.status = 'banned' then perform private.require_staff('users.ban'); end if;
  if old.id is null then raise exception 'Account not found' using errcode = 'P0002'; end if;
  if exists (select 1 from public.admin_members where user_id = p_user) then
    raise exception 'Remove this person''s staff access first' using errcode = '42501';
  end if;
  why := private.require_reason(p_reason);
  if p_until is not null and (p_status <> 'suspended' or p_until <= now()) then
    raise exception 'An end date must be in the future, and only applies to a suspension' using errcode = '22023';
  end if;
  update public.profiles set status = p_status, status_until = p_until,
    status_reason = case when p_status = 'active' then null else why end where id = p_user;
  perform private.audit('user.' || case p_status when 'active' then 'restore' when 'banned' then 'ban' else 'suspend' end, 'user', p_user::text,
    jsonb_build_object('status', old.status, 'until', old.status_until), jsonb_build_object('status', p_status, 'until', p_until), why);
  insert into public.security_events (user_id, kind, severity) values (p_user, 'account.' || p_status, case when p_status = 'active' then 'info' else 'warning' end);
end $$;

-- Give someone a staff role, or change it. Super Admin only.
create function public.admin_set_staff_role(p_user uuid, p_role public.staff_role, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare old public.admin_members; why text;
begin
  perform private.require_staff('staff.manage');
  why := private.require_reason(p_reason);
  if not private.is_active(p_user) then raise exception 'That account does not exist or is not active' using errcode = 'P0002'; end if;
  select * into old from public.admin_members where user_id = p_user for update;
  insert into public.admin_members (user_id, role, granted_by) values (p_user, p_role, auth.uid())
  on conflict (user_id) do update set role = excluded.role, granted_by = excluded.granted_by, disabled_at = null;
  perform private.audit('staff.set_role', 'user', p_user::text,
    case when old.user_id is null then null else jsonb_build_object('role', old.role, 'disabled', old.disabled_at is not null) end,
    jsonb_build_object('role', p_role), why);
  insert into public.security_events (user_id, kind, severity, details) values (p_user, 'staff.role_changed', 'warning', jsonb_build_object('role', p_role));
end $$;

create function public.admin_remove_staff(p_user uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare old public.admin_members; why text;
begin
  perform private.require_staff('staff.manage');
  why := private.require_reason(p_reason);
  delete from public.admin_members where user_id = p_user returning * into old;
  if old.user_id is null then raise exception 'That person is not staff' using errcode = 'P0002'; end if;
  perform private.audit('staff.remove', 'user', p_user::text, jsonb_build_object('role', old.role), null, why);
  insert into public.security_events (user_id, kind, severity) values (p_user, 'staff.removed', 'warning');
end $$;

create function public.admin_set_setting(p_key text, p_value jsonb, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare old public.platform_settings; why text;
begin
  perform private.require_staff('settings.write');
  why := private.require_reason(p_reason);
  select * into old from public.platform_settings where key = p_key for update;
  if old.key is null then raise exception 'Unknown setting' using errcode = 'P0002'; end if;
  if p_value is null or jsonb_typeof(p_value) <> jsonb_typeof(old.value) then
    raise exception 'The value must be a %', jsonb_typeof(old.value) using errcode = '22023';
  end if;
  if jsonb_typeof(p_value) = 'number' and p_value::numeric <= 0 then raise exception 'The value must be above zero' using errcode = '22023'; end if;
  update public.platform_settings set value = p_value, updated_by = auth.uid() where key = p_key;
  perform private.audit('settings.change', 'setting', p_key, old.value, p_value, why);
end $$;

-- What the signed-in person may do; used by the admin app to decide what to show.
create function public.my_staff_access() returns table (role public.staff_role, permissions text[], needs_two_step boolean)
language sql stable security definer set search_path = '' as $$
  select m.role, array(select rp.permission from public.role_permissions rp where rp.role = m.role order by 1),
         coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
  from public.admin_members m where m.user_id = auth.uid() and m.disabled_at is null and private.is_active(m.user_id);
$$;

-- One-time setup, run by the owner in the Supabase SQL editor:
--   select private.bootstrap_super_admin('you@example.com');
create function private.bootstrap_super_admin(p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if exists (select 1 from public.admin_members where role = 'super_admin') then
    raise exception 'A Super Admin already exists' using errcode = '42501';
  end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email)) and email_confirmed_at is not null;
  if uid is null then raise exception 'No verified account has that email. Register and verify it first' using errcode = 'P0002'; end if;
  insert into public.admin_members (user_id, role) values (uid, 'super_admin')
  on conflict (user_id) do update set role = 'super_admin', disabled_at = null;
  insert into public.admin_activity_logs (action, target_type, target_id, after, reason)
  values ('staff.bootstrap', 'user', uid::text, '{"role":"super_admin"}', 'First Super Admin, created from the SQL editor');
  return 'Super Admin created';
end $$;

-- ===== 20261222100300_access.sql =====
-- MFV platform: grants and Row Level Security.
-- Everything is closed first, then opened one item at a time. A request must pass both the grant and the policy.

do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

revoke all on all tables    in schema public from anon, authenticated, service_role, public;
revoke all on all sequences in schema public from anon, authenticated, service_role, public;
revoke all on all functions in schema public, private from anon, authenticated, service_role, public;
-- The same for anything later migrations add, so a new table is never open by accident.
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges revoke execute on functions from public;

grant usage on schema public to anon, authenticated, service_role;
grant usage on schema private to anon, authenticated;
grant execute on function private.is_active(uuid), private.staff_can(text), private.may_save_history(boolean) to authenticated;

-- ---------- Server key (Edge Functions) ----------
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage on all sequences in schema public to service_role;
-- Even the server key cannot hand out staff access, change permissions or edit the audit log.
revoke insert, update, delete on public.admin_members, public.role_permissions from service_role;
revoke update, delete on public.admin_activity_logs from service_role;
grant execute on function public.consume_rate_limit(text, int, int), public.track_usage(text, text, bigint), public.purge_old_records() to service_role;

-- ---------- Everyone, including guests ----------
grant select (key, value, is_public) on public.platform_settings to anon, authenticated;
create policy "public settings" on public.platform_settings for select to anon, authenticated using (is_public);

-- ---------- Signed-in users: their own rows ----------
grant select, update (display_name, avatar_path) on public.profiles to authenticated;
-- A suspended person can still read their own profile, to see why.
create policy "own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "edit own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid()) and (select private.is_active())) with check (id = (select auth.uid()));

grant select, update (theme, language, default_expiry_hours) on public.user_preferences to authenticated;
create policy "own preferences" on public.user_preferences for select to authenticated using (user_id = (select auth.uid()) and (select private.is_active()));
create policy "edit own preferences" on public.user_preferences for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_active())) with check (user_id = (select auth.uid()));

grant select, update (save_history, save_file_names, email_security, email_announcements) on public.user_settings to authenticated;
create policy "own settings" on public.user_settings for select to authenticated using (user_id = (select auth.uid()) and (select private.is_active()));
create policy "edit own settings" on public.user_settings for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_active())) with check (user_id = (select auth.uid()));

grant select on public.user_activity to authenticated;
create policy "own activity" on public.user_activity for select to authenticated using (user_id = (select auth.uid()) and (select private.is_active()));

grant select, delete, insert (tool, file_count, bytes_in, bytes_out, status, file_names) on public.conversion_history to authenticated;
create policy "own history" on public.conversion_history for select to authenticated using (user_id = (select auth.uid()) and (select private.is_active()));
create policy "delete own history" on public.conversion_history for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_active()));
create policy "add own history" on public.conversion_history for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_active()) and private.may_save_history(file_names is not null));

-- The code hash, owner token hash and storage key are left out of the grants, so no browser can read them.
grant select (id, owner_id, method, status, file_count, total_bytes, downloads, created_at, expires_at, ended_at) on public.transfer_sessions to authenticated;
create policy "own transfers" on public.transfer_sessions for select to authenticated using (owner_id = (select auth.uid()) and (select private.is_active()));
grant select (transfer_id, fid, name, size, mime) on public.transfer_files to authenticated;
create policy "files of visible transfers" on public.transfer_files for select to authenticated
  using (exists (select 1 from public.transfer_sessions t where t.id = transfer_id));

grant select, delete, update (read_at) on public.notifications to authenticated;
create policy "own notifications" on public.notifications for select to authenticated using (user_id = (select auth.uid()) and (select private.is_active()));
create policy "mark own notifications" on public.notifications for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_active())) with check (user_id = (select auth.uid()));
create policy "delete own notifications" on public.notifications for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_active()));

grant select on public.support_requests, public.support_messages to authenticated;
create policy "own requests" on public.support_requests for select to authenticated using (user_id = (select auth.uid()) and (select private.is_active()));
create policy "messages on own requests" on public.support_messages for select to authenticated
  using (not internal and (select private.is_active()) and exists (select 1 from public.support_requests r where r.id = request_id and r.user_id = (select auth.uid())));

-- ---------- Staff: read access by permission. Changes go through the admin_ functions. ----------
create policy "staff: users" on public.profiles for select to authenticated using ((select private.staff_can('users.read')));
create policy "staff: activity" on public.user_activity for select to authenticated using ((select private.staff_can('users.read')));
create policy "staff: transfers" on public.transfer_sessions for select to authenticated using ((select private.staff_can('transfers.read')));
create policy "staff: requests" on public.support_requests for select to authenticated using ((select private.staff_can('support.manage')));
create policy "staff: messages" on public.support_messages for select to authenticated using ((select private.staff_can('support.manage')));
grant select on public.usage_daily, public.admin_members, public.admin_activity_logs, public.security_events to authenticated;
create policy "staff: usage" on public.usage_daily for select to authenticated using ((select private.staff_can('analytics.read')));
create policy "staff: staff list" on public.admin_members for select to authenticated using ((select private.staff_can('staff.read')));
create policy "staff: audit log" on public.admin_activity_logs for select to authenticated using ((select private.staff_can('audit.read')));
create policy "staff: security events" on public.security_events for select to authenticated using ((select private.staff_can('security.read')));
grant select (description, updated_by, updated_at) on public.platform_settings to authenticated;
create policy "staff: settings" on public.platform_settings for select to authenticated using ((select private.staff_can('settings.read')));

grant execute on function
  public.admin_set_user_status(uuid, public.account_status, text, timestamptz),
  public.admin_set_staff_role(uuid, public.staff_role, text),
  public.admin_remove_staff(uuid, text),
  public.admin_set_setting(text, jsonb, text),
  public.my_staff_access() to authenticated;

-- ---------- Live updates ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- ===== 20261222200000_accounts.sql =====
-- MFV accounts: two-step enforcement, sign-in and sign-up checks, and a record of security changes.

-- ---------- Two-step sign-in is enforced here, not only on screen ----------
create function private.account_ok(uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = uid
    and (p.status = 'active' or (p.status = 'suspended' and p.status_until <= now())));
$$;

-- True if the caller has no authenticator app, or used it for this session.
create function private.two_step_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified');
$$;

-- Every "own data" policy calls this, so all of them now require the second step when it is switched on.
create or replace function private.is_active(uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.account_ok(uid) and (uid is distinct from auth.uid() or private.two_step_ok());
$$;

-- Must answer before the second step, so the admin app can ask for it.
create or replace function public.my_staff_access() returns table (role public.staff_role, permissions text[], needs_two_step boolean)
language sql stable security definer set search_path = '' as $$
  select m.role, array(select rp.permission from public.role_permissions rp where rp.role = m.role order by 1),
         coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
  from public.admin_members m where m.user_id = auth.uid() and m.disabled_at is null and private.account_ok(m.user_id);
$$;

-- ---------- Supabase Auth hooks (switched on in the dashboard; see docs/SETUP-ACCOUNTS.md) ----------
-- Refuses new accounts while sign-ups are switched off in platform settings.
create function public.hook_before_user_created(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  if exists (select 1 from public.platform_settings where key = 'signups_enabled' and value = 'false'::jsonb) then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'New accounts are paused at the moment. Please try again later.'));
  end if;
  return '{}'::jsonb;
end $$;

-- Refuses to issue or renew a session for a suspended or banned account.
create function public.hook_access_token(event jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare p record;
begin
  select status, status_until into p from public.profiles where id = (event ->> 'user_id')::uuid;
  if p.status = 'banned' or (p.status = 'suspended' and (p.status_until is null or p.status_until > now())) then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message',
      case when p.status = 'banned' then 'This account has been closed. Contact support if you think this is a mistake.'
           when p.status_until is null then 'This account is suspended. Contact support for help.'
           else 'This account is suspended until ' || to_char(p.status_until at time zone 'utc', 'FMDD Mon YYYY HH24:MI') || ' UTC.' end));
  end if;
  return jsonb_build_object('claims', event -> 'claims');
end $$;

revoke all on function public.hook_before_user_created(jsonb), public.hook_access_token(jsonb) from public, anon, authenticated, service_role;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_before_user_created(jsonb), public.hook_access_token(jsonb) to supabase_auth_admin;
grant select (id, status, status_until) on public.profiles to supabase_auth_admin;
grant select (key, value) on public.platform_settings to supabase_auth_admin;
create policy "auth server: account status" on public.profiles for select to supabase_auth_admin using (true);
create policy "auth server: settings" on public.platform_settings for select to supabase_auth_admin using (true);

-- ---------- Record of sign-ins and security changes ----------
create function private.on_user_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.last_sign_in_at is distinct from old.last_sign_in_at and new.last_sign_in_at is not null then
    insert into public.user_activity (user_id, action) values (new.id, 'account.signed_in');
  end if;
  if new.email_confirmed_at is not null and old.email_confirmed_at is null then
    insert into public.user_activity (user_id, action) values (new.id, 'account.verified');
    insert into public.email_outbox (to_user, template, priority) values (new.id, 'welcome', 7);
  end if;
  if new.encrypted_password is distinct from old.encrypted_password and coalesce(old.encrypted_password, '') <> '' then
    insert into public.user_activity (user_id, action) values (new.id, 'account.password_changed');
    insert into public.security_events (user_id, kind) values (new.id, 'account.password_changed');
    insert into public.notifications (user_id, kind, title, body, link) values (new.id, 'security', 'Your password was changed', 'If this wasn''t you, reset your password now.', '#/forgot');
  end if;
  if new.email is distinct from old.email and old.email is not null then
    insert into public.user_activity (user_id, action) values (new.id, 'account.email_changed');
    insert into public.security_events (user_id, kind) values (new.id, 'account.email_changed');
    insert into public.notifications (user_id, kind, title) values (new.id, 'security', 'Your email address was changed');
  end if;
  return new;
end $$;
revoke all on function private.on_user_changed(), private.account_ok(uuid), private.two_step_ok() from public, anon, authenticated;
create trigger mfv_user_changed after update on auth.users for each row execute function private.on_user_changed();

-- ===== 20261222300000_support.sql =====
-- MFV support: users open requests and reply through these functions, which check ownership, size and rate.

create function public.create_support_request(p_subject text, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_subject, ''))) not between 3 and 200 then raise exception 'The subject must be 3 to 200 characters' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 10 and 5000 then raise exception 'The message must be 10 to 5,000 characters' using errcode = '22023'; end if;
  if not public.consume_rate_limit('support-new:' || auth.uid(), 5, 86400) then
    raise exception 'You can open 5 requests a day. Add to an existing one, or try again tomorrow' using errcode = '54000';
  end if;
  insert into public.support_requests (user_id, subject) values (auth.uid(), trim(p_subject)) returning id into rid;
  insert into public.support_messages (request_id, author_id, body) values (rid, auth.uid(), trim(p_body));
  return rid;
end $$;

create function public.reply_support_request(p_request uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.support_requests;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into r from public.support_requests where id = p_request and user_id = auth.uid() for update;
  if r.id is null then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if r.status = 'closed' then raise exception 'This request is closed. Please open a new one' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 5000 then raise exception 'The message must be 1 to 5,000 characters' using errcode = '22023'; end if;
  if not public.consume_rate_limit('support-reply:' || auth.uid(), 30, 86400) then
    raise exception 'Too many messages today. Please try again tomorrow' using errcode = '54000';
  end if;
  insert into public.support_messages (request_id, author_id, body) values (r.id, auth.uid(), trim(p_body));
  update public.support_requests set status = 'open' where id = r.id;  -- a new message reopens a resolved request
end $$;

revoke all on function public.create_support_request(text, text), public.reply_support_request(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.create_support_request(text, text), public.reply_support_request(uuid, text) to authenticated;

-- ===== 20261222400000_transfers.sql =====
-- MFV Transfer: cloud links. Files sit in Cloudflare R2; this keeps the records, enforces every limit and
-- decides which stored files must be deleted. Only the server functions can call most of it.
-- Errors with a PTnnn code reach the caller as HTTP status nnn with the message shown here.

-- ---------- Stored files waiting to be deleted ----------
-- A file is "stored" while its row has a storage_key. Clearing the key or deleting the row, for any reason
-- (expiry, removal, a deleted account), queues the file here, so nothing is left behind.
create table public.storage_deletions (
  storage_key   text primary key,
  size          bigint not null default 0,         -- still counts towards the storage cap until deleted
  uploads_until timestamptz not null,              -- the upload address works until then, so delete once more after it
  next_try      timestamptz not null default now(),
  attempts      int not null default 0
);
create index storage_deletions_next_idx on public.storage_deletions (next_try);
alter table public.storage_deletions enable row level security;
revoke all on public.storage_deletions from anon, authenticated, service_role, public;

create function private.queue_storage_deletion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.storage_key is not null then
    insert into public.storage_deletions (storage_key, size, uploads_until)
    values (old.storage_key, old.size, coalesce((select created_at from public.transfer_sessions where id = old.transfer_id), now()) + interval '65 minutes')
    on conflict (storage_key) do nothing;
  end if;
  return null;
end $$;
create trigger queue_deleted_file after delete on public.transfer_files for each row execute function private.queue_storage_deletion();
create trigger queue_cleared_file after update of storage_key on public.transfer_files for each row
  when (old.storage_key is distinct from new.storage_key) execute function private.queue_storage_deletion();

create function private.storage_used() returns bigint
language sql stable security definer set search_path = '' as $$
  select (coalesce((select sum(size) from public.transfer_files where storage_key is not null), 0)
        + coalesce((select sum(size) from public.storage_deletions), 0))::bigint;
$$;

create function private.setting_number(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::numeric from public.platform_settings where key = p_key and jsonb_typeof(value) = 'number'), p_default);
$$;

-- ---------- Creating a link ----------
create function public.create_transfer(p_id text, p_owner uuid, p_who text, p_code_hash text, p_token_hash text, p_hours int, p_files jsonb) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  max_files int := private.setting_number('transfer_max_files', 20);
  max_mb    numeric := private.setting_number('transfer_max_mb', 100);
  per_hour  int := private.setting_number('transfer_per_hour', 10);
  n int; total bigint; ends timestamptz := now() + make_interval(hours => p_hours);
begin
  if p_owner is not null and not private.account_ok(p_owner) then raise exception 'Your account can''t create links at the moment.' using errcode = 'PT403'; end if;
  n := case when jsonb_typeof(p_files) = 'array' then jsonb_array_length(p_files) else 0 end;
  if n = 0 then raise exception 'Choose at least one file.' using errcode = 'PT400'; end if;
  if n > max_files then raise exception 'Up to % files per cloud transfer.', max_files using errcode = 'PT400'; end if;
  if exists (select 1 from jsonb_array_elements(p_files) f where jsonb_typeof(f -> 'size') is distinct from 'number' or (f ->> 'size')::numeric <= 0 or (f ->> 'size')::numeric % 1 <> 0) then
    raise exception 'Every file must have a size greater than 0 bytes.' using errcode = 'PT400';
  end if;
  if (select sum((f ->> 'size')::numeric) from jsonb_array_elements(p_files) f) > max_mb * 1048576 then
    raise exception 'Cloud transfers are limited to % MB. Use a direct transfer for larger files.', max_mb using errcode = 'PT413';
  end if;
  select sum((f ->> 'size')::bigint) into total from jsonb_array_elements(p_files) f;
  if not coalesce((select value @> to_jsonb(p_hours) from public.platform_settings where key = 'transfer_expiry_hours'), p_hours in (1, 24)) then
    raise exception 'Choose one of the expiry times shown.' using errcode = 'PT400';
  end if;
  if not public.consume_rate_limit('transfer:' || p_who, per_hour, 3600) or (p_owner is not null and not public.consume_rate_limit('transfer:' || p_owner, per_hour, 3600)) then
    raise exception 'Upload limit reached: up to % cloud transfers an hour. Try a direct transfer, or try again later.', per_hour using errcode = 'PT429';
  end if;
  -- One at a time from here, so simultaneous uploads cannot pass the cap together.
  perform pg_advisory_xact_lock(hashtext('mfv.storage'));
  if private.storage_used() + total > private.setting_number('storage_cap_gb', 8) * 1073741824 then
    raise exception 'MFV’s temporary storage is full right now. Use a direct transfer, or try again later.' using errcode = 'PT507';
  end if;
  insert into public.transfer_sessions (id, owner_id, method, status, code_hash, owner_token_hash, file_count, total_bytes, expires_at)
  values (p_id, p_owner, 'link', 'uploading', p_code_hash, p_token_hash, n, total, ends);
  insert into public.transfer_files (transfer_id, fid, name, size, mime, storage_key)
  select p_id, f ->> 'fid', f ->> 'name', (f ->> 'size')::bigint, f ->> 'mime', 't/' || p_id || '/' || (f ->> 'fid') from jsonb_array_elements(p_files) f;
  perform public.track_usage('transfers_created');
  return ends;
end $$;

-- Makes a link live. The server function has already checked that every file arrived.
create function public.complete_transfer(p_id text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t public.transfer_sessions;
begin
  update public.transfer_sessions set status = 'ready' where id = p_id and status = 'uploading' and expires_at > now() returning * into t;
  if t.id is null then return false; end if;
  perform public.track_usage('transfers_ready');
  perform public.track_usage('files_uploaded', '', t.file_count);
  perform public.track_usage('bytes_uploaded', '', t.total_bytes);
  return true;
end $$;

-- ---------- Downloading ----------
-- Counts the download and returns where the files are, in one step, so the limit cannot be passed by asking twice at once.
create function public.issue_download(p_id text, p_fid text default null) returns table (fid text, name text, size bigint, mime text, storage_key text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare t public.transfer_sessions; max_downloads int := private.setting_number('transfer_max_downloads', 50); total bigint;
begin
  select * into t from public.transfer_sessions s where s.id = p_id for update;
  if t.id is null or t.status not in ('uploading', 'ready') or t.expires_at <= now() or (t.owner_id is not null and not private.account_ok(t.owner_id)) then
    raise exception 'This link has expired or was removed by the sender. Files are deleted automatically when a link expires.' using errcode = 'PT410';
  end if;
  if t.status = 'uploading' then raise exception 'The sender is still uploading these files. Try again in a moment.' using errcode = 'PT409'; end if;
  if t.downloads >= max_downloads then raise exception 'This link has reached its download limit (%).', max_downloads using errcode = 'PT429'; end if;
  select sum(f.size) into total from public.transfer_files f where f.transfer_id = p_id and (p_fid is null or f.fid = p_fid);
  if total is null then raise exception 'File not found in this transfer.' using errcode = 'PT404'; end if;
  update public.transfer_sessions s set downloads = s.downloads + 1 where s.id = p_id;
  perform public.track_usage('downloads');
  perform public.track_usage('bytes_download_issued', '', total);
  if t.downloads = 0 and t.owner_id is not null then
    insert into public.notifications (user_id, kind, title, body, link)
    values (t.owner_id, 'transfer', 'Your files were downloaded', 'Someone opened a link you shared for the first time.', '#/account/transfers');
  end if;
  return query select f.fid, f.name, f.size, f.mime, f.storage_key from public.transfer_files f where f.transfer_id = p_id and (p_fid is null or f.fid = p_fid) order by f.fid;
end $$;

-- ---------- Ending a link ----------
-- Stops the link at once and queues its files for deletion. What stays in the sender's history follows their privacy settings.
create function public.end_transfer(p_id text, p_status public.transfer_status) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t public.transfer_sessions; keep_history boolean; keep_names boolean;
begin
  if p_status in ('uploading', 'ready') then raise exception 'Not an end status' using errcode = '22023'; end if;
  update public.transfer_sessions set status = p_status, ended_at = now(), code_hash = null, owner_token_hash = null
  where id = p_id and status in ('uploading', 'ready') returning * into t;
  if t.id is null then return false; end if;
  perform public.track_usage('transfers_' || p_status);
  select s.save_history, s.save_file_names into keep_history, keep_names from public.user_settings s where s.user_id = t.owner_id;
  if t.owner_id is not null and coalesce(keep_history, false) and coalesce(keep_names, false) then
    update public.transfer_files set storage_key = null where transfer_id = p_id;
  else
    delete from public.transfer_files where transfer_id = p_id;
  end if;
  if t.owner_id is not null and not coalesce(keep_history, false) then delete from public.transfer_sessions where id = p_id; end if;
  return true;
end $$;

create function private.expire_transfers() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select id, status, expires_at from public.transfer_sessions
    where status in ('uploading', 'ready') and (expires_at <= now() or (status = 'uploading' and created_at <= now() - interval '65 minutes')) order by expires_at limit 500
  loop
    if public.end_transfer(r.id, case when r.status = 'uploading' then 'failed' else 'expired' end::public.transfer_status) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------- Working through the deletion queue ----------
create function public.take_storage_deletions(p_limit int default 50) returns setof text
language sql security definer set search_path = '' as $$
  update public.storage_deletions d set attempts = d.attempts + 1, next_try = now() + make_interval(mins => least(60, 2 ^ least(d.attempts + 1, 6))::int)
  where d.storage_key in (select q.storage_key from public.storage_deletions q where q.next_try <= now() order by q.next_try limit least(greatest(p_limit, 1), 200) for update skip locked)
  returning d.storage_key;
$$;

create function public.finish_storage_deletions(p_keys text[]) returns void
language sql security definer set search_path = '' as $$
  delete from public.storage_deletions where storage_key = any (p_keys) and uploads_until <= now();
  update public.storage_deletions set size = 0, attempts = 0, next_try = uploads_until where storage_key = any (p_keys);
$$;

-- ---------- Direct transfers, for a signed-in sender's history ----------
create function public.record_direct_transfer(p_files int, p_bytes bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not private.may_save_history(false) then return; end if;
  if not public.consume_rate_limit('direct:' || auth.uid(), 100, 3600) then return; end if;
  insert into public.transfer_sessions (id, owner_id, method, status, file_count, total_bytes, expires_at, ended_at)
  values (left(replace(gen_random_uuid()::text, '-', ''), 22), auth.uid(), 'direct', 'completed', p_files, p_bytes, now() + interval '1 second', now());
end $$;

-- ---------- Schedule ----------
-- Expiry runs inside the database. Deleting stored files needs the "jobs" function, which is called only when there is work.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

-- The key the database shows to the "jobs" function. Made here, so nobody has to copy it around.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'mfv_jobs_key') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'mfv_jobs_key', 'Lets the schedule call the jobs function');
  end if;
end $$;

create function public.check_jobs_key(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select char_length(coalesce(p_key, '')) = 64 and exists (select 1 from vault.decrypted_secrets where name = 'mfv_jobs_key' and decrypted_secret = p_key);
$$;

-- Run once per project, in the SQL Editor: select private.set_project_url('https://PROJECT-ID.supabase.co');
create function private.set_project_url(p_url text) returns text
language plpgsql security definer set search_path = '' as $$
declare sid uuid; u text := rtrim(trim(p_url), '/');
begin
  if u is null or u !~ '^https://[a-z0-9]{20}\.supabase\.co$' then raise exception 'Use the project address, like https://abcdefghijklmnopqrst.supabase.co' using errcode = '22023'; end if;
  select id into sid from vault.secrets where name = 'mfv_project_url';
  if sid is null then perform vault.create_secret(u, 'mfv_project_url', 'Address of this project'); else perform vault.update_secret(sid, u); end if;
  return 'Saved. Cleanup will run every 5 minutes.';
end $$;

create function private.run_jobs() returns void
language plpgsql security definer set search_path = '' as $$
declare u text; k text;
begin
  perform private.expire_transfers();
  if not exists (select 1 from public.storage_deletions where next_try <= now()) then return; end if;
  select decrypted_secret into u from vault.decrypted_secrets where name = 'mfv_project_url';
  select decrypted_secret into k from vault.decrypted_secrets where name = 'mfv_jobs_key';
  if u is null or k is null then return; end if;
  perform net.http_post(url := u || '/functions/v1/jobs', body := '{}'::jsonb, headers := jsonb_build_object('content-type', 'application/json', 'x-mfv-jobs-key', k), timeout_milliseconds := 25000);
end $$;

select cron.schedule('mfv-jobs', '*/5 * * * *', 'select private.run_jobs()');
select cron.schedule('mfv-retention', '17 4 * * *', 'select public.purge_old_records()');

-- ---------- Who may call what ----------
revoke all on function public.create_transfer(text, uuid, text, text, text, int, jsonb), public.complete_transfer(text), public.issue_download(text, text), public.end_transfer(text, public.transfer_status),
  public.take_storage_deletions(int), public.finish_storage_deletions(text[]), public.check_jobs_key(text), public.record_direct_transfer(int, bigint),
  private.queue_storage_deletion(), private.storage_used(), private.setting_number(text, numeric), private.expire_transfers(), private.set_project_url(text), private.run_jobs()
  from public, anon, authenticated, service_role;
grant execute on function public.create_transfer(text, uuid, text, text, text, int, jsonb), public.complete_transfer(text), public.issue_download(text, text), public.end_transfer(text, public.transfer_status),
  public.take_storage_deletions(int), public.finish_storage_deletions(text[]), public.check_jobs_key(text) to service_role;
grant execute on function public.record_direct_transfer(int, bigint) to authenticated;

-- ===== 20261222500000_admin.sql =====
-- MFV admin app: what staff can look up and do. As before, each action checks the permission, makes the change
-- and writes the audit entry in one transaction. Also the queue for emails that are not sent by Supabase Auth.

insert into public.platform_settings (key, value, is_public, description) values
  ('email_daily_limit', '80', false, 'Queued emails sent in any 24 hours. Leaves room for sign-up and reset emails within Resend''s daily allowance');

-- Expiry choices drive real deadlines, so a typing mistake must not get through.
create function private.guard_setting() returns trigger language plpgsql set search_path = '' as $$
declare h jsonb; bad boolean := false;
begin
  if new.key <> 'transfer_expiry_hours' then return new; end if;
  bad := jsonb_array_length(new.value) not between 1 and 6;
  for h in select e from jsonb_array_elements(new.value) e loop
    if jsonb_typeof(h) <> 'number' then bad := true;
    elsif h::numeric % 1 <> 0 or h::numeric not between 1 and 168 then bad := true;
    end if;
  end loop;
  if bad then raise exception 'Use 1 to 6 whole numbers of hours, from 1 to 168' using errcode = '22023'; end if;
  return new;
end $$;
create trigger guard_setting before update on public.platform_settings for each row execute function private.guard_setting();

-- File names can be private. Staff see that a transfer exists and its size; only its owner can read the names.
drop policy "files of visible transfers" on public.transfer_files;
create policy "files of own transfers" on public.transfer_files for select to authenticated
  using (exists (select 1 from public.transfer_sessions t where t.id = transfer_id and t.owner_id = (select auth.uid())));

-- ---------- Totals ----------
create function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff('analytics.read');
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'users_new', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'users_blocked', (select count(*) from public.profiles where status = 'banned' or (status = 'suspended' and (status_until is null or status_until > now()))),
    'links_active', (select count(*) from public.transfer_sessions where method = 'link' and status = 'ready' and expires_at > now()),
    'links_uploading', (select count(*) from public.transfer_sessions where status = 'uploading' and expires_at > now()),
    'storage_used', private.storage_used(),
    'storage_cap', (private.setting_number('storage_cap_gb', 8) * 1073741824)::bigint,
    'deletions_late', (select count(*) from public.storage_deletions where attempts > 3),
    'support_open', (select count(*) from public.support_requests where status = 'open'),
    'emails_queued', (select count(*) from public.email_outbox where status in ('queued', 'sending')),
    'emails_failed', (select count(*) from public.email_outbox where status = 'failed' and created_at > now() - interval '7 days'));
end $$;

create function public.admin_usage(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare first_day date := (now() at time zone 'utc')::date - (least(greatest(p_days, 1), 90) - 1);
begin
  perform private.require_staff('analytics.read');
  return jsonb_build_object(
    'days', (select jsonb_agg(jsonb_build_object('day', d::date, 'metrics', coalesce((select jsonb_object_agg(x.metric, x.n) from
              (select u.metric, sum(u.count) n from public.usage_daily u where u.day = d::date group by u.metric) x), '{}')) order by d)
              from generate_series(first_day::timestamp, (now() at time zone 'utc')::date::timestamp, interval '1 day') d),
    'tools', coalesce((select jsonb_agg(jsonb_build_object('tool', t.tool, 'count', t.n) order by t.n desc) from
              (select u.tool, sum(u.count) n from public.usage_daily u where u.metric = 'conversions' and u.tool <> '' and u.day >= first_day group by u.tool order by 2 desc limit 15) t), '[]'));
end $$;

-- ---------- Users ----------
create function public.admin_list_users(p_search text default '', p_status public.account_status default null, p_limit int default 25, p_offset int default 0)
returns table (id uuid, email text, display_name text, status public.account_status, status_until timestamptz, created_at timestamptz, last_sign_in_at timestamptz, role public.staff_role)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare q text := lower(trim(coalesce(p_search, '')));
begin
  perform private.require_staff('users.read');
  return query
    select p.id, u.email::text, p.display_name, p.status, p.status_until, p.created_at, u.last_sign_in_at, m.role
    from public.profiles p join auth.users u on u.id = p.id left join public.admin_members m on m.user_id = p.id and m.disabled_at is null
    where (q = '' or position(q in lower(u.email)) > 0 or position(q in lower(coalesce(p.display_name, ''))) > 0 or p.id::text = q) and (p_status is null or p.status = p_status)
    order by p.created_at desc, p.id limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0);
end $$;

-- Names for lists that hold only account IDs.
create function public.admin_people(p_ids uuid[]) returns table (id uuid, email text, display_name text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_staff('users.read');
  return query select p.id, u.email::text, p.display_name from public.profiles p join auth.users u on u.id = p.id where p.id = any (p_ids[1:200]);
end $$;

-- Opening someone's record is logged. It holds counts, never file names or the tools they used.
create function public.admin_view_user(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform private.require_staff('users.read');
  select jsonb_build_object('id', p.id, 'email', u.email, 'display_name', p.display_name, 'status', p.status, 'status_reason', p.status_reason, 'status_until', p.status_until,
    'created_at', p.created_at, 'last_sign_in_at', u.last_sign_in_at, 'verified', u.email_confirmed_at is not null,
    'two_step', exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified'),
    'role', (select m.role from public.admin_members m where m.user_id = p.id and m.disabled_at is null),
    'conversions', (select count(*) from public.conversion_history c where c.user_id = p.id),
    'transfers', (select count(*) from public.transfer_sessions t where t.owner_id = p.id),
    'requests', (select count(*) from public.support_requests s where s.user_id = p.id))
  into r from public.profiles p join auth.users u on u.id = p.id where p.id = p_user;
  if r is null then raise exception 'Account not found' using errcode = 'P0002'; end if;
  perform private.audit('user.view', 'user', p_user::text, null, null, null);
  return r;
end $$;

create function public.admin_delete_user(p_user uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare why text; mail text;
begin
  perform private.require_staff('users.delete');
  why := private.require_reason(p_reason);
  if p_user = auth.uid() or exists (select 1 from public.admin_members where user_id = p_user) then
    raise exception 'Remove this person''s staff access first' using errcode = '42501';
  end if;
  delete from auth.users where id = p_user returning email into mail;  -- everything linked goes too, and stored files are queued for deletion
  if not found then raise exception 'Account not found' using errcode = 'P0002'; end if;
  perform private.audit('user.delete', 'user', p_user::text, null, null, why);
  if mail is not null then insert into public.email_outbox (to_email, template, priority) values (mail, 'account_deleted', 3); end if;
end $$;

-- Tell people when their account is suspended, banned or restored.
create function private.on_status_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.email_outbox (to_user, template, payload, priority)
  values (new.id, 'account_status', jsonb_build_object('status', new.status, 'until', new.status_until, 'reason', new.status_reason), 3);
  return null;
end $$;
create trigger status_changed after update of status on public.profiles for each row when (old.status is distinct from new.status) execute function private.on_status_changed();

-- ---------- Transfers ----------
create function public.admin_revoke_transfer(p_id text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare why text; t public.transfer_sessions;
begin
  perform private.require_staff('transfers.revoke');
  why := private.require_reason(p_reason);
  select * into t from public.transfer_sessions where id = p_id;
  if t.id is null or not public.end_transfer(p_id, 'revoked') then raise exception 'That link has already ended' using errcode = 'P0002'; end if;
  perform private.audit('transfer.revoke', 'transfer', p_id, jsonb_build_object('status', t.status, 'files', t.file_count, 'bytes', t.total_bytes, 'owner', t.owner_id), null, why);
  if t.owner_id is not null then
    insert into public.notifications (user_id, kind, title, body, link) values (t.owner_id, 'account', 'A link you shared was removed', 'MFV staff removed it. Contact support if you have questions.', '#/account/support');
  end if;
end $$;

-- ---------- Support ----------
create function public.admin_reply_support(p_request uuid, p_body text, p_internal boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.support_requests;
begin
  perform private.require_staff('support.manage');
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 5000 then raise exception 'The message must be 1 to 5,000 characters' using errcode = '22023'; end if;
  select * into r from public.support_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found' using errcode = 'P0002'; end if;
  insert into public.support_messages (request_id, author_id, internal, body) values (r.id, auth.uid(), p_internal, trim(p_body));
  perform private.audit(case when p_internal then 'support.note' else 'support.reply' end, 'support', r.id::text, null, null, null);
  if p_internal then return; end if;
  update public.support_requests set status = 'pending', assigned_to = coalesce(assigned_to, auth.uid()) where id = r.id;
  if r.user_id is not null then
    insert into public.notifications (user_id, kind, title, body, link) values (r.user_id, 'support', 'Support replied', left(r.subject, 140), '#/account/support/' || r.id);
    insert into public.email_outbox (to_user, template, payload, priority) values (r.user_id, 'support_reply', jsonb_build_object('id', r.id, 'subject', r.subject), 4);
  end if;
end $$;

create function public.admin_update_support(p_request uuid, p_status public.support_status, p_priority public.priority_level, p_assign uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare old public.support_requests;
begin
  perform private.require_staff('support.manage');
  if p_assign is not null and not exists (select 1 from public.admin_members m join public.role_permissions rp on rp.role = m.role
    where m.user_id = p_assign and m.disabled_at is null and rp.permission = 'support.manage') then
    raise exception 'That person cannot answer support' using errcode = '22023';
  end if;
  select * into old from public.support_requests where id = p_request for update;
  if old.id is null then raise exception 'Request not found' using errcode = 'P0002'; end if;
  update public.support_requests set status = p_status, priority = p_priority, assigned_to = p_assign where id = p_request;
  perform private.audit('support.update', 'support', p_request::text, jsonb_build_object('status', old.status, 'priority', old.priority, 'assigned_to', old.assigned_to),
    jsonb_build_object('status', p_status, 'priority', p_priority, 'assigned_to', p_assign), null);
end $$;

-- ---------- Messages to users ----------
create function private.check_message(p_title text, p_body text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if char_length(trim(coalesce(p_title, ''))) not between 3 and 140 then raise exception 'The title must be 3 to 140 characters' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 3 and 2000 then raise exception 'The message must be 3 to 2,000 characters' using errcode = '22023'; end if;
end $$;

create function public.admin_notify_user(p_user uuid, p_title text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_staff('notifications.send');
  perform private.check_message(p_title, p_body);
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Account not found' using errcode = 'P0002'; end if;
  insert into public.notifications (user_id, kind, title, body) values (p_user, 'account', trim(p_title), trim(p_body));
  perform private.audit('message.user', 'user', p_user::text, null, jsonb_build_object('title', trim(p_title)), null);
end $$;

-- In the app for everyone active. By email only for people who asked for announcements.
create function public.admin_announce(p_title text, p_body text, p_email boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare shown int; mailed int := 0;
begin
  perform private.require_staff('notifications.send');
  perform private.check_message(p_title, p_body);
  if not public.consume_rate_limit('announce', 5, 86400) then raise exception 'Up to 5 announcements a day. Please try again tomorrow' using errcode = '54000'; end if;
  insert into public.notifications (user_id, kind, title, body) select id, 'announcement', trim(p_title), trim(p_body) from public.profiles where status = 'active';
  get diagnostics shown = row_count;
  if p_email then
    insert into public.email_outbox (to_user, template, payload, priority)
    select p.id, 'announcement', jsonb_build_object('title', trim(p_title), 'body', trim(p_body)), 9
    from public.profiles p join public.user_settings s on s.user_id = p.id join auth.users u on u.id = p.id
    where p.status = 'active' and s.email_announcements and u.email_confirmed_at is not null;
    get diagnostics mailed = row_count;
  end if;
  perform private.audit('message.announce', 'everyone', null, null, jsonb_build_object('title', trim(p_title), 'shown', shown, 'emailed', mailed), null);
  return jsonb_build_object('shown', shown, 'emailed', mailed);
end $$;

-- Opting out also stops announcements that are already waiting to be sent.
create function private.on_opt_out() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.email_outbox where to_user = new.user_id and template = 'announcement' and status = 'queued';
  return null;
end $$;
create trigger opted_out after update of email_announcements on public.user_settings for each row when (old.email_announcements and not new.email_announcements) execute function private.on_opt_out();

create function public.unsubscribe(p_user uuid) returns void
language sql security definer set search_path = '' as $$ update public.user_settings set email_announcements = false where user_id = p_user; $$;

-- ---------- Sending queued email ----------
create function public.take_emails(p_limit int default 20) returns table (id bigint, to_user uuid, email text, template text, payload jsonb)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare room int;
begin
  perform pg_advisory_xact_lock(hashtext('mfv.email'));
  room := private.setting_number('email_daily_limit', 80) - (select count(*) from public.email_outbox o
    where (o.status = 'sent' and o.sent_at > now() - interval '24 hours') or (o.status = 'sending' and o.send_after > now()));
  if room <= 0 then return; end if;
  return query
    with picked as (  -- "sending" and past its time means the last attempt never reported back
      select o.id from public.email_outbox o where o.status in ('queued', 'sending') and o.send_after <= now()
      order by o.priority, o.send_after, o.id limit least(room, greatest(p_limit, 1), 50) for update skip locked),
    marked as (
      update public.email_outbox o set status = 'sending', attempts = o.attempts + 1, send_after = now() + interval '15 minutes' from picked where o.id = picked.id
      returning o.id, o.to_user, o.to_email, o.template, o.payload, o.priority)
    select k.id, k.to_user, coalesce(k.to_email, u.email::text), k.template, k.payload from marked k left join auth.users u on u.id = k.to_user order by k.priority, k.id;
end $$;

create function public.finish_email(p_id bigint, p_ok boolean, p_error text default null) returns void
language sql security definer set search_path = '' as $$
  update public.email_outbox set
    status = case when p_ok then 'sent' when attempts >= 5 then 'failed' else 'queued' end::public.email_status,
    sent_at = case when p_ok then now() end, payload = case when p_ok then '{}'::jsonb else payload end, last_error = left(p_error, 200),
    send_after = case when p_ok then send_after else now() + make_interval(mins => attempts * attempts * 10) end
  where id = p_id and status = 'sending';
$$;

create or replace function private.run_jobs() returns void
language plpgsql security definer set search_path = '' as $$
declare u text; k text;
begin
  perform private.expire_transfers();
  if not exists (select 1 from public.storage_deletions where next_try <= now())
    and not exists (select 1 from public.email_outbox where status in ('queued', 'sending') and send_after <= now()) then return; end if;
  select decrypted_secret into u from vault.decrypted_secrets where name = 'mfv_project_url';
  select decrypted_secret into k from vault.decrypted_secrets where name = 'mfv_jobs_key';
  if u is null or k is null then return; end if;
  perform net.http_post(url := u || '/functions/v1/jobs', body := '{}'::jsonb, headers := jsonb_build_object('content-type', 'application/json', 'x-mfv-jobs-key', k), timeout_milliseconds := 25000);
end $$;

-- ---------- Who may call what ----------
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname in ('admin_overview', 'admin_usage', 'admin_list_users', 'admin_people', 'admin_view_user', 'admin_delete_user', 'admin_revoke_transfer', 'admin_reply_support',
      'admin_update_support', 'admin_notify_user', 'admin_announce', 'unsubscribe', 'take_emails', 'finish_email'))
      or (n.nspname = 'private' and p.proname in ('guard_setting', 'on_status_changed', 'on_opt_out', 'check_message', 'run_jobs')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    if f::text ~ '^(public\.)?admin_' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
grant execute on function public.unsubscribe(uuid), public.take_emails(int), public.finish_email(bigint, boolean, text) to service_role;

-- ===== 20261222600000_launch_review.sql =====
-- Launch security review: staff read accounts only through admin_ functions, so opening a record always leaves an audit entry.
-- Before this, staff could also read the profiles and activity tables directly, which was not logged.
drop policy "staff: users" on public.profiles;
drop policy "staff: activity" on public.user_activity;

create or replace function public.admin_view_user(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform private.require_staff('users.read');
  select jsonb_build_object('id', p.id, 'email', u.email, 'display_name', p.display_name, 'status', p.status, 'status_reason', p.status_reason, 'status_until', p.status_until,
    'created_at', p.created_at, 'last_sign_in_at', u.last_sign_in_at, 'verified', u.email_confirmed_at is not null,
    'two_step', exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified'),
    'role', (select m.role from public.admin_members m where m.user_id = p.id and m.disabled_at is null),
    'conversions', (select count(*) from public.conversion_history c where c.user_id = p.id),
    'transfers', (select count(*) from public.transfer_sessions t where t.owner_id = p.id),
    'requests', (select count(*) from public.support_requests s where s.user_id = p.id),
    'activity', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'created_at', a.created_at) order by a.id desc)
      from (select x.id, x.action, x.created_at from public.user_activity x where x.user_id = p.id order by x.id desc limit 20) a), '[]'))
  into r from public.profiles p join auth.users u on u.id = p.id where p.id = p_user;
  if r is null then raise exception 'Account not found' using errcode = 'P0002'; end if;
  perform private.audit('user.view', 'user', p_user::text, null, null, null);
  return r;
end $$;

-- ===== 20261222700000_platform_controls.sql =====
-- Platform controls, profile pictures, signed-in devices, notification choices and support categories.

-- ---------- Switches the Super Admin can change without a new release ----------
insert into public.platform_settings (key, value, is_public, description) values
  ('maintenance_mode', 'false', true, 'Pauses converting and new transfers. Links already shared keep working'),
  ('transfer_enabled', 'true',  true, 'Allow new MFV transfers. Links already shared keep working'),
  ('tools_disabled',   '[]',    true, 'Tools that are switched off'),
  ('formats_disabled', '[]',    true, 'File types the tools do not accept'),
  ('max_mb_image',     '100',   true, 'Largest image to convert, in MB'),
  ('max_mb_pdf',       '300',   true, 'Largest PDF to convert, in MB'),
  ('max_mb_doc',       '60',    true, 'Largest document to convert, in MB'),
  ('max_mb_any',       '500',   true, 'Largest file for tools that take any type, in MB'),
  ('direct_max_mb',    '2048',  true, 'Largest direct transfer, in MB. Files are held in the receiving browser''s memory');

create or replace function private.guard_setting() returns trigger language plpgsql set search_path = '' as $$
declare h jsonb; bad boolean := false;
begin
  if new.key = 'transfer_expiry_hours' then
    bad := jsonb_array_length(new.value) not between 1 and 6;
    for h in select e from jsonb_array_elements(new.value) e loop
      if jsonb_typeof(h) <> 'number' then bad := true;
      elsif h::numeric % 1 <> 0 or h::numeric not between 1 and 168 then bad := true;
      end if;
    end loop;
    if bad then raise exception 'Use 1 to 6 whole numbers of hours, from 1 to 168' using errcode = '22023'; end if;
  elsif new.key in ('tools_disabled', 'formats_disabled') then
    for h in select e from jsonb_array_elements(new.value) e loop
      if jsonb_typeof(h) <> 'string' or (h #>> '{}') !~ '^[a-z0-9-]{1,60}$' then bad := true; end if;
    end loop;
    if bad then raise exception 'Use short names in small letters' using errcode = '22023'; end if;
  elsif new.key like 'max\_mb\_%' or new.key = 'direct_max_mb' then
    if new.value::numeric % 1 <> 0 or new.value::numeric not between 1 and 4096 then
      raise exception 'Use a whole number of MB, from 1 to 4096' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

-- The site hides these features. This is what actually stops new cloud links.
create function private.guard_new_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.platform_settings where (key = 'transfer_enabled' and value = 'false'::jsonb) or (key = 'maintenance_mode' and value = 'true'::jsonb)) then
    raise exception 'New transfers are paused at the moment. Please try again later.' using errcode = 'PT503';
  end if;
  return new;
end $$;
create trigger guard_new_link before insert on public.transfer_sessions for each row when (new.method = 'link') execute function private.guard_new_link();

-- ---------- Registration ----------
alter table public.profiles add column terms_accepted_at timestamptz;

create or replace function private.on_user_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name, terms_accepted_at)
  values (new.id, nullif(left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), 80), ''),
    case when new.raw_user_meta_data ->> 'accepted_terms' = 'true' then now() end);
  insert into public.user_preferences (user_id) values (new.id);
  insert into public.user_settings (user_id) values (new.id);
  insert into public.user_activity (user_id, action) values (new.id, 'account.created');
  return new;
end $$;

-- ---------- Notification choices ----------
alter table public.user_settings
  add column notify_transfers boolean not null default true,
  add column email_support boolean not null default true;
grant update (notify_transfers, email_support) on public.user_settings to authenticated;

create function private.respect_choices() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'notifications' then
    if exists (select 1 from public.user_settings where user_id = new.user_id and not notify_transfers) then return null; end if;
  elsif exists (select 1 from public.user_settings where user_id = new.to_user and not email_support) then return null;
  end if;
  return new;
end $$;
create trigger respect_choices before insert on public.notifications for each row when (new.kind = 'transfer') execute function private.respect_choices();
create trigger respect_choices before insert on public.email_outbox for each row when (new.template = 'support_reply') execute function private.respect_choices();

-- ---------- Profile pictures: a private bucket with one small picture per person ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 262144, array['image/jpeg']) on conflict (id) do nothing;

create policy "mfv avatar: read own"    on storage.objects for select to authenticated using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg' and (select private.is_active()));
create policy "mfv avatar: add own"     on storage.objects for insert to authenticated with check (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg' and (select private.is_active()));
create policy "mfv avatar: replace own" on storage.objects for update to authenticated using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg' and (select private.is_active()))
  with check (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');
create policy "mfv avatar: remove own"  on storage.objects for delete to authenticated using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg' and (select private.is_active()));

alter table public.profiles add constraint avatar_is_own check (avatar_path is null or avatar_path = id::text || '/avatar.jpg');

-- Storage files must be deleted through its API, so a deleted account's picture joins the same queue as link files.
create function private.queue_avatar_deletion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'avatars' and name = old.id::text || '/avatar.jpg') then
    insert into public.storage_deletions (storage_key, uploads_until) values ('avatars/' || old.id || '/avatar.jpg', now()) on conflict (storage_key) do nothing;
  end if;
  return null;
end $$;
create trigger queue_avatar_deletion after delete on public.profiles for each row execute function private.queue_avatar_deletion();

-- ---------- Signed-in devices ----------
create function public.my_sessions() returns table (id uuid, created_at timestamptz, last_used timestamptz, user_agent text, is_current boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query select s.id, s.created_at, coalesce(s.refreshed_at at time zone 'utc', s.created_at), left(s.user_agent, 300), s.id::text = coalesce(auth.jwt() ->> 'session_id', '')
    from auth.sessions s where s.user_id = auth.uid() and (s.not_after is null or s.not_after > now()) order by 5 desc, 3 desc limit 20;
end $$;

create function public.end_my_session(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_id::text = coalesce(auth.jwt() ->> 'session_id', '') then raise exception 'Use Sign out to end this session' using errcode = '22023'; end if;
  delete from auth.sessions where id = p_id and user_id = auth.uid();
  if not found then raise exception 'That device is already signed out' using errcode = 'P0002'; end if;
  insert into public.user_activity (user_id, action) values (auth.uid(), 'account.session_ended');
end $$;

-- ---------- A person's own totals ----------
create function public.my_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select jsonb_build_object(
      'conversions', count(*) filter (where c.status = 'completed'), 'failed', count(*) filter (where c.status = 'failed'),
      'files', coalesce(sum(c.file_count) filter (where c.status = 'completed'), 0), 'bytes', coalesce(sum(c.bytes_in) filter (where c.status = 'completed'), 0))
      from public.conversion_history c where c.user_id = auth.uid())
    || jsonb_build_object(
      'tools', coalesce((select jsonb_agg(jsonb_build_object('tool', t.tool, 'count', t.n, 'last', t.last) order by t.last desc) from
        (select tool, count(*) n, max(created_at) last from public.conversion_history where user_id = auth.uid() group by tool order by 3 desc limit 6) t), '[]'),
      'transfers', (select count(*) from public.transfer_sessions where owner_id = auth.uid()),
      'links_active', (select count(*) from public.transfer_sessions where owner_id = auth.uid() and method = 'link' and status = 'ready' and expires_at > now()),
      'support_open', (select count(*) from public.support_requests where user_id = auth.uid() and status in ('open', 'pending')));
end $$;

-- ---------- Support categories ----------
alter table public.support_requests add column category text not null default 'general'
  check (category in ('general', 'conversion', 'transfer', 'account', 'privacy', 'bug'));

drop function public.create_support_request(text, text);
create function public.create_support_request(p_subject text, p_body text, p_category text default 'general') returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(p_category, '') not in ('general', 'conversion', 'transfer', 'account', 'privacy', 'bug') then raise exception 'Choose a category' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_subject, ''))) not between 3 and 200 then raise exception 'The subject must be 3 to 200 characters' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 10 and 5000 then raise exception 'The message must be 10 to 5,000 characters' using errcode = '22023'; end if;
  if not public.consume_rate_limit('support-new:' || auth.uid(), 5, 86400) then
    raise exception 'You can open 5 requests a day. Add to an existing one, or try again tomorrow' using errcode = '54000';
  end if;
  insert into public.support_requests (user_id, subject, category) values (auth.uid(), trim(p_subject), p_category) returning id into rid;
  insert into public.support_messages (request_id, author_id, body) values (rid, auth.uid(), trim(p_body));
  return rid;
end $$;

-- ---------- Admin totals and system health ----------
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff('analytics.read');
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'users_new', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    -- A session in use renews itself about once an hour, so this counts people seen in the last day.
    'users_active', (select count(distinct s.user_id) from auth.sessions s where coalesce(s.refreshed_at at time zone 'utc', s.created_at) > now() - interval '24 hours'),
    'users_suspended', (select count(*) from public.profiles where status = 'suspended' and (status_until is null or status_until > now())),
    'users_banned', (select count(*) from public.profiles where status = 'banned'),
    'users_blocked', (select count(*) from public.profiles where status = 'banned' or (status = 'suspended' and (status_until is null or status_until > now()))),
    'conversions', (select coalesce(sum(count), 0) from public.usage_daily where metric = 'conversions'),
    'conversions_failed', (select coalesce(sum(count), 0) from public.usage_daily where metric = 'conversions_failed'),
    'transfers', (select coalesce(sum(count), 0) from public.usage_daily where metric in ('direct_completed', 'transfers_ready')),
    'links_active', (select count(*) from public.transfer_sessions where method = 'link' and status = 'ready' and expires_at > now()),
    'links_uploading', (select count(*) from public.transfer_sessions where status = 'uploading' and expires_at > now()),
    'storage_used', private.storage_used(),
    'storage_cap', (private.setting_number('storage_cap_gb', 8) * 1073741824)::bigint,
    'deletions_late', (select count(*) from public.storage_deletions where attempts > 3),
    'support_open', (select count(*) from public.support_requests where status = 'open'),
    'emails_queued', (select count(*) from public.email_outbox where status in ('queued', 'sending')),
    'emails_failed', (select count(*) from public.email_outbox where status = 'failed' and created_at > now() - interval '7 days'));
end $$;

create function public.admin_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff('analytics.read');
  return jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'jobs_connected', exists (select 1 from vault.secrets where name = 'mfv_project_url'),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('name', j.jobname, 'last', r.start_time, 'status', r.status) order by j.jobname)
      from cron.job j left join lateral (select d.start_time, d.status from cron.job_run_details d where d.jobid = j.jobid order by d.runid desc limit 1) r on true
      where j.jobname in ('mfv-jobs', 'mfv-retention')), '[]'),
    'deletions_waiting', (select count(*) from public.storage_deletions where next_try <= now()),
    'deletions_late', (select count(*) from public.storage_deletions where attempts > 3),
    'emails_waiting', (select count(*) from public.email_outbox where status in ('queued', 'sending') and send_after <= now()),
    'emails_failed', (select count(*) from public.email_outbox where status = 'failed' and created_at > now() - interval '7 days'));
end $$;

-- ---------- Who may call what ----------
revoke all on function public.my_sessions(), public.end_my_session(uuid), public.my_stats(), public.create_support_request(text, text, text), public.admin_health(),
  private.guard_new_link(), private.respect_choices(), private.queue_avatar_deletion() from public, anon, authenticated, service_role;
grant execute on function public.my_sessions(), public.end_my_session(uuid), public.my_stats(), public.create_support_request(text, text, text), public.admin_health() to authenticated;

-- ===== Record what was applied =====
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text not null primary key, statements text[], name text);
insert into supabase_migrations.schema_migrations (version, name) values
  ('20261222100000', 'tables'),
  ('20261222100100', 'rules'),
  ('20261222100200', 'admin_functions'),
  ('20261222100300', 'access'),
  ('20261222200000', 'accounts'),
  ('20261222300000', 'support'),
  ('20261222400000', 'transfers'),
  ('20261222500000', 'admin'),
  ('20261222600000', 'launch_review'),
  ('20261222700000', 'platform_controls')
on conflict (version) do nothing;
commit;
select 'MFV database ready: ' || count(*) || ' tables' as result from pg_tables where schemaname = 'public';
