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
