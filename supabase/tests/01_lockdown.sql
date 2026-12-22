-- Structure: nothing is open unless it is on these lists. A new table or function fails here until it is reviewed.
begin;
create extension if not exists pgtap with schema extensions;
-- Let every role report results: our own default rules hide new functions, including the test library's.
do $$ declare f regprocedure; begin
  for f in select d.objid::regprocedure from pg_depend d join pg_extension e on e.oid = d.refobjid
           where e.extname = 'pgtap' and d.deptype = 'e' and d.classid = 'pg_proc'::regclass loop
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
end $$;
set local search_path = public, extensions;
select plan(10);

select is_empty($$ select tablename from pg_tables where schemaname = 'public' and not rowsecurity $$, 'every table has Row Level Security on');

select results_eq($$ select distinct (table_name::text collate "default") from information_schema.column_privileges where grantee = 'anon' and table_schema = 'public' $$,
  array['platform_settings'], 'guests can reach only public settings');

select is_empty($$ select table_name, privilege_type from information_schema.table_privileges
  where grantee in ('anon', 'authenticated') and table_schema = 'public'
    and (privilege_type in ('INSERT', 'UPDATE', 'TRUNCATE', 'TRIGGER', 'REFERENCES')
      or (privilege_type = 'DELETE' and table_name not in ('conversion_history', 'notifications'))) $$, 'browsers have no whole-table write access');

select set_eq($$ select (table_name || '.' || column_name)::text collate "default" from information_schema.column_privileges
  where grantee = 'authenticated' and table_schema = 'public' and privilege_type = 'UPDATE' $$,
  array['profiles.display_name','profiles.avatar_path','user_preferences.theme','user_preferences.language','user_preferences.default_expiry_hours',
        'user_settings.save_history','user_settings.save_file_names','user_settings.email_security','user_settings.email_announcements','user_settings.notify_transfers','user_settings.email_support','notifications.read_at'],
  'signed-in users can edit only these columns');

select is_empty($$ select table_name, column_name from information_schema.column_privileges
  where grantee in ('anon', 'authenticated') and column_name in ('code_hash', 'owner_token_hash', 'storage_key') $$, 'transfer secrets are never readable by a browser');

select is_empty($$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') $$, 'guests can call no functions');

select set_eq($$ select p.proname::text collate "default" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') $$,
  array['admin_set_user_status','admin_set_staff_role','admin_remove_staff','admin_set_setting','my_staff_access','create_support_request','reply_support_request','record_direct_transfer',
        'admin_overview','admin_usage','admin_list_users','admin_people','admin_view_user','admin_delete_user','admin_revoke_transfer','admin_reply_support','admin_update_support','admin_notify_user','admin_announce','admin_health','my_sessions','end_my_session','my_stats'], 'signed-in users can call only these functions');

select set_eq($$ select p.proname::text collate "default" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')) $$,
  array['is_active', 'staff_can', 'may_save_history'], 'only the policy checks among the private functions can be run by a browser role');

select is_empty($$ select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosecdef and not coalesce(p.proconfig::text like '%search_path%', false) $$, 'privileged functions pin their search path');

select is_empty($$ select 1 where has_table_privilege('service_role', 'public.admin_members', 'insert, update, delete')
  or has_table_privilege('service_role', 'public.role_permissions', 'insert, update, delete')
  or has_table_privilege('service_role', 'public.admin_activity_logs', 'update, delete') $$, 'the server key cannot grant staff access or edit the audit log');

select * from finish();
rollback;
