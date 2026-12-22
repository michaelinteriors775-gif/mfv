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
