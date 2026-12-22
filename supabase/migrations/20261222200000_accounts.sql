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
