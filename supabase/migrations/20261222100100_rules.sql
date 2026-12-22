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
