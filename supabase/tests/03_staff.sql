-- Staff roles: each can do its own job and nothing more.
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
select plan(47);

create function pg_temp.act_as(n text, aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000000' || n, 'role', 'authenticated', 'aal', aal)::text, true) $$;
grant execute on function pg_temp.act_as(text, text) to anon, authenticated;

-- 01, 02 super admins; 03 admin; 04 support; 05 analyst; 10, 11 users; 12 unverified
insert into auth.users (id, email, email_confirmed_at) select ('00000000-0000-0000-0000-0000000000' || n)::uuid, 'u' || n || '@test.local', case when n <> '12' then now() end
  from unnest(array['01','02','03','04','05','10','11','12']) n;

select throws_ok($$ select private.bootstrap_super_admin('u12@test.local') $$, 'P0002', null, 'the first Super Admin needs a verified email');
select is(private.bootstrap_super_admin('U01@test.local'), 'Super Admin created', 'the owner can create the first Super Admin');
select throws_ok($$ select private.bootstrap_super_admin('u10@test.local') $$, '42501', null, 'the setup step works only once');
select throws_ok($$ delete from admin_members where role = 'super_admin' $$, '42501', null, 'the last Super Admin cannot be removed, even from the SQL editor');
select throws_ok($$ delete from auth.users where email = 'u01@test.local' $$, '42501', null, 'nor by deleting their account');

set local role authenticated;
select pg_temp.act_as('01', 'aal1');
select throws_ok($$ select admin_set_staff_role('00000000-0000-0000-0000-000000000003', 'admin', 'New admin') $$, '42501', null, 'no staff power without two-step sign-in');
select is((select needs_two_step from my_staff_access()), true, 'staff are told to finish two-step sign-in');
select is_empty('select * from admin_activity_logs', 'no audit log without two-step sign-in');

select pg_temp.act_as('01');
select throws_ok($$ select admin_set_staff_role('00000000-0000-0000-0000-000000000003', 'admin', ' x ') $$, '22023', null, 'a role change needs a reason');
select lives_ok($$ select admin_set_staff_role('00000000-0000-0000-0000-000000000003', 'admin', 'Runs operations') $$, 'Super Admin adds an Admin');
select lives_ok($$ select admin_set_staff_role('00000000-0000-0000-0000-000000000004', 'support', 'Answers users') $$, 'Super Admin adds Support');
select lives_ok($$ select admin_set_staff_role('00000000-0000-0000-0000-000000000005', 'analyst', 'Reads reports') $$, 'Super Admin adds an Analyst');
select throws_ok($$ select admin_set_staff_role(auth.uid(), 'admin', 'Step down myself') $$, '42501', null, 'a Super Admin cannot change their own role');
select throws_ok($$ select admin_remove_staff(auth.uid(), 'Leaving the team') $$, '42501', null, 'or remove their own access');
select lives_ok($$ select admin_set_staff_role('00000000-0000-0000-0000-000000000002', 'super_admin', 'Second owner') $$, 'a second Super Admin can be added');
select lives_ok($$ select admin_set_setting('transfer_max_mb', '200', 'Raise the limit') $$, 'Super Admin changes a setting');
select throws_ok($$ select admin_set_setting('transfer_max_mb', '"lots"', 'Wrong type') $$, '22023', null, 'a setting keeps its type');
select throws_ok($$ select admin_set_setting('transfer_max_mb', '-5', 'Negative limit') $$, '22023', null, 'a limit must be above zero');
select throws_ok($$ select admin_set_setting('nope', '1', 'Unknown key') $$, 'P0002', null, 'unknown settings are refused');

-- Admin
select pg_temp.act_as('03');
select is((select count(*)::int from profiles), 1, 'Admin cannot read accounts around the log');
select lives_ok($$ select admin_set_user_status('00000000-0000-0000-0000-000000000010', 'suspended', 'Spam reports', now() + interval '3 days') $$, 'Admin suspends a user');
select throws_ok($$ select admin_set_user_status('00000000-0000-0000-0000-000000000010', 'banned', 'no') $$, '22023', null, 'a ban needs a reason');
select throws_ok($$ select admin_set_user_status('00000000-0000-0000-0000-000000000010', 'banned', 'Repeated abuse', now() + interval '1 day') $$, '22023', null, 'a ban has no end date');
select lives_ok($$ select admin_set_user_status('00000000-0000-0000-0000-000000000010', 'banned', 'Repeated abuse') $$, 'Admin bans a user');
select throws_ok($$ select admin_set_user_status('00000000-0000-0000-0000-000000000004', 'suspended', 'Office politics') $$, '42501', null, 'Admin cannot suspend other staff');
select throws_ok($$ select admin_set_user_status('00000000-0000-0000-0000-000000000001', 'banned', 'Take over the site') $$, '42501', null, 'Admin cannot ban a Super Admin');
select throws_ok($$ select admin_set_staff_role('00000000-0000-0000-0000-000000000011', 'admin', 'My friend') $$, '42501', null, 'Admin cannot grant roles');
select throws_ok($$ select admin_set_staff_role(auth.uid(), 'super_admin', 'Promote myself') $$, '42501', null, 'Admin cannot promote themself');
select throws_ok($$ select admin_set_setting('transfer_max_mb', '999', 'More please') $$, '42501', null, 'Admin cannot change settings');
select isnt_empty($$ select 1 from admin_activity_logs where action = 'user.ban' and actor_id = auth.uid() and reason = 'Repeated abuse' and before ->> 'status' = 'suspended' $$, 'the ban is in the audit log with its reason');
select throws_ok('delete from admin_activity_logs', '42501', null, 'Admin cannot delete log entries');
select is_empty('select * from conversion_history', 'staff cannot browse conversion history');

-- Support
select pg_temp.act_as('04');
select is((select count(*)::int from profiles), 1, 'nor can Support');
select throws_ok($$ select admin_set_user_status('00000000-0000-0000-0000-000000000011', 'suspended', 'Rude message') $$, '42501', null, 'Support cannot suspend');
select is_empty('select * from admin_activity_logs', 'Support cannot read the audit log');
select is_empty('select * from security_events', 'Support cannot read security events');

-- Analyst
select pg_temp.act_as('05');
select is((select count(*)::int from profiles), 1, 'Analyst sees no other users');
select is_empty('select * from support_requests', 'Analyst sees no support requests');
select throws_ok($$ select admin_set_user_status('00000000-0000-0000-0000-000000000011', 'suspended', 'Just because') $$, '42501', null, 'Analyst cannot suspend');

-- Banned user, then removal takes effect at once
select pg_temp.act_as('10');
select is_empty('select * from user_activity', 'a banned user has no access');
select pg_temp.act_as('01');
select lives_ok($$ select admin_remove_staff('00000000-0000-0000-0000-000000000003', 'Left the team') $$, 'Super Admin removes an Admin');
select pg_temp.act_as('03');
select throws_ok($$ select admin_set_user_status('00000000-0000-0000-0000-000000000011', 'banned', 'Parting gift') $$, '42501', null, 'a removed Admin loses power at once, in the same session');

-- Log and server key
reset role;
select set_config('request.jwt.claims', '', true);
select throws_ok($$ update admin_activity_logs set reason = 'x' $$, '42501', null, 'the audit log cannot be edited, even by the database owner');
select throws_ok('truncate admin_activity_logs', '42501', null, 'or emptied');
insert into admin_activity_logs (action, target_type, created_at) values ('user.ban', 'user', now() - interval '25 months');
select lives_ok('select purge_old_records()', 'the cleanup runs');
select is((select count(*)::int from admin_activity_logs where created_at < now() - interval '24 months'), 0, 'and removes only entries past retention');
set local role service_role;
select throws_ok($$ insert into admin_members (user_id, role) values ('00000000-0000-0000-0000-000000000011', 'super_admin') $$, '42501', null, 'the server key cannot create staff');

select * from finish();
rollback;
