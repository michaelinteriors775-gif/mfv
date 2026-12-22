-- The admin app: each role can do its own job, everything is logged, and queued email is sent once.
begin;
create extension if not exists pgtap with schema extensions;
do $$ declare f regprocedure; begin
  for f in select d.objid::regprocedure from pg_depend d join pg_extension e on e.oid = d.refobjid
           where e.extname = 'pgtap' and d.deptype = 'e' and d.classid = 'pg_proc'::regclass loop
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
end $$;
set local search_path = public, extensions;
select plan(62);

create function pg_temp.uid(n text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-0000000000' || n)::uuid $$;
create function pg_temp.act_as(n text, aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(n), 'role', 'authenticated', 'aal', aal)::text, true) $$;
grant execute on function pg_temp.uid(text), pg_temp.act_as(text, text) to anon, authenticated, service_role;
-- 01 super admin; 03 admin; 04 support; 05 analyst; 10, 11, 12 users
insert into auth.users (id, email, email_confirmed_at) select pg_temp.uid(n), 'u' || n || '@test.local', now() from unnest(array['01','03','04','05','10','11','12']) n;
insert into admin_members (user_id, role) values (pg_temp.uid('01'), 'super_admin'), (pg_temp.uid('03'), 'admin'), (pg_temp.uid('04'), 'support'), (pg_temp.uid('05'), 'analyst');
update user_settings set email_announcements = true where user_id in (pg_temp.uid('10'), pg_temp.uid('11'));
update profiles set display_name = '50% off_er' where id = pg_temp.uid('11');
insert into support_requests (id, user_id, subject) values (pg_temp.uid('77'), pg_temp.uid('10'), 'Cannot convert');
insert into usage_daily (day, metric, tool, count) values ((now() at time zone 'utc')::date, 'conversions', 'txt-to-pdf', 3), ((now() at time zone 'utc')::date, 'conversions', 'heic-to-jpg', 4);
select create_transfer(repeat('x', 22), pg_temp.uid('10'), 'v', repeat('1', 64), repeat('2', 64), 24, '[{"fid":"f1","name":"a.txt","mime":"text/plain","size":10}]');
select create_transfer(repeat('y', 22), pg_temp.uid('11'), 'v', repeat('3', 64), repeat('2', 64), 24, '[{"fid":"f1","name":"b.txt","mime":"text/plain","size":10}]');
delete from email_outbox;

-- Nobody without staff access, or without the second step
set local role authenticated;
select pg_temp.act_as('10');
select throws_ok('select admin_overview()', '42501', null, 'a user cannot see totals');
select throws_ok('select admin_list_users()', '42501', null, 'or list users');
select throws_ok($$ select admin_people(array[pg_temp.uid('11')]) $$, '42501', null, 'or look up an email address');
select throws_ok($$ select admin_announce('Hello', 'Everyone') $$, '42501', null, 'or announce');
select throws_ok($$ select admin_reply_support(pg_temp.uid('77'), 'I am support') $$, '42501', null, 'or answer as support');
select pg_temp.act_as('01', 'aal1');
select throws_ok('select admin_list_users()', '42501', null, 'a Super Admin without two-step sign-in cannot either');
select throws_ok($$ select admin_delete_user(pg_temp.uid('12'), 'Asked by email') $$, '42501', null, 'or delete anyone');

-- Analyst: totals only
select pg_temp.act_as('05');
select is((admin_overview() ->> 'users')::int, 7, 'Analyst sees totals');
select is((select sum((t ->> 'count')::int)::int from jsonb_array_elements(admin_usage(7) -> 'tools') t), 7, 'and which tools are used');
select is(jsonb_array_length(admin_usage(7) -> 'days'), 7, 'with a row for every day');
select throws_ok('select admin_list_users()', '42501', null, 'Analyst cannot list users');
select throws_ok($$ select admin_view_user(pg_temp.uid('10')) $$, '42501', null, 'or open one');
select is_empty('select id from transfer_sessions', 'or see transfers');
select throws_ok($$ select admin_reply_support(pg_temp.uid('77'), 'Hello') $$, '42501', null, 'or answer support');

-- Support
select pg_temp.act_as('04');
select is((select count(*)::int from admin_list_users()), 7, 'Support lists users');
select is((select count(*)::int from admin_list_users('U1')), 3, 'searching ignores capitals');
select is((select count(*)::int from admin_list_users('%')), 1, 'and treats symbols as plain text');
select is((select role::text from admin_list_users('u03')), 'admin', 'staff are marked');
select is(admin_view_user(pg_temp.uid('10')) ->> 'transfers', '1', 'Support opens a user');
select is(admin_view_user(pg_temp.uid('10')) #>> '{activity,0,action}', 'account.created', 'with their recent activity');
select is_empty($$ select 1 from user_activity where user_id <> auth.uid() $$, 'which cannot be read any other way');
reset role;
select is((select count(*)::int from admin_activity_logs where action = 'user.view' and actor_id = pg_temp.uid('04')), 2, 'and every opening is logged');
set local role authenticated;
select is((select count(*)::int from transfer_sessions), 2, 'and sees transfers');
select is_empty('select name from transfer_files', 'but never the names of the files');
select throws_ok($$ select admin_revoke_transfer(repeat('x', 22), 'Looks bad to me') $$, '42501', null, 'but cannot remove one');
select throws_ok($$ select admin_delete_user(pg_temp.uid('12'), 'Asked by email') $$, '42501', null, 'or delete an account');
select throws_ok($$ select admin_notify_user(pg_temp.uid('12'), 'Hello', 'There') $$, '42501', null, 'or send notices');
select lives_ok($$ select admin_reply_support(pg_temp.uid('77'), 'Is this the abusive one?', true) $$, 'Support adds a private note');
select is((select status::text from support_requests), 'open', 'a note does not change the request');
select lives_ok($$ select admin_reply_support(pg_temp.uid('77'), 'Which file is it?') $$, 'and replies');
select is((select status || '/' || (assigned_to = auth.uid()) from support_requests), 'pending/true', 'which waits for the user, assigned to whoever answered');
select throws_ok($$ select admin_reply_support(pg_temp.uid('77'), '  ') $$, '22023', null, 'an empty reply is refused');
select throws_ok($$ select admin_update_support(pg_temp.uid('77'), 'open', 'high', pg_temp.uid('05')) $$, '22023', null, 'a request cannot be given to an Analyst');
select lives_ok($$ select admin_update_support(pg_temp.uid('77'), 'resolved', 'high', null) $$, 'Support resolves it');

-- The user's side
select pg_temp.act_as('10');
select results_eq('select body from support_messages', array['Which file is it?'], 'the user sees the reply but never the note');
select is((select count(*)::int from notifications where kind = 'support'), 1, 'and is told once');

-- Admin
select pg_temp.act_as('03');
select throws_ok($$ select admin_revoke_transfer(repeat('x', 22), 'no') $$, '22023', null, 'removing a link needs a reason');
select lives_ok($$ select admin_revoke_transfer(repeat('x', 22), 'Reported as malware') $$, 'Admin removes a link');
select throws_ok($$ select admin_revoke_transfer(repeat('x', 22), 'Reported as malware') $$, 'P0002', null, 'once');
select throws_ok($$ select admin_delete_user(pg_temp.uid('01'), 'Take over the site') $$, '42501', null, 'Admin cannot delete a Super Admin');
select throws_ok($$ select admin_delete_user(pg_temp.uid('04'), 'Office politics') $$, '42501', null, 'or other staff');
select throws_ok($$ select admin_delete_user(auth.uid(), 'Leaving the team') $$, '42501', null, 'or themself');
select throws_ok($$ select admin_delete_user(pg_temp.uid('11'), '') $$, '22023', null, 'deleting needs a reason');
select lives_ok($$ select admin_delete_user(pg_temp.uid('11'), 'Asked by email') $$, 'Admin deletes an account');
select throws_ok($$ select admin_delete_user(pg_temp.uid('11'), 'Asked by email') $$, 'P0002', null, 'which is then gone');
select lives_ok($$ select admin_notify_user(pg_temp.uid('12'), 'Hello', 'A note for you') $$, 'Admin sends a notice');
select is(admin_announce('New tools', 'Try them today', true), '{"shown": 6, "emailed": 1}'::jsonb, 'an announcement is emailed only to people who asked');
select lives_ok($$ select admin_set_user_status(pg_temp.uid('12'), 'suspended', 'Spam reports') $$, 'Admin suspends an account');
select set_eq($$ select action from admin_activity_logs where actor_id = auth.uid() $$, array['transfer.revoke','user.delete','message.user','message.announce','user.suspend'], 'every action is in the audit log');
select is((select reason from admin_activity_logs where action = 'user.delete'), 'Asked by email', 'with its reason');
select pg_temp.act_as('01');
select throws_ok($$ select admin_set_setting('transfer_expiry_hours', '[1, 9999]', 'Longer links') $$, '22023', null, 'an unsafe expiry is refused');
select throws_ok($$ select admin_set_setting('transfer_expiry_hours', '[1, "x"]', 'Longer links') $$, '22023', null, 'and so is one that is not a number');
select lives_ok($$ select admin_set_setting('transfer_expiry_hours', '[1, 72]', 'Longer links') $$, 'a sensible one is saved');

-- Queued email
reset role;
select set_config('request.jwt.claims', '', true);
select ok(exists (select 1 from storage_deletions where storage_key = 't/' || repeat('y', 22) || '/f1'), 'a deleted account''s files are queued for deletion');
select set_eq('select template from email_outbox', array['support_reply','account_deleted','announcement','account_status'], 'the right emails are waiting');
set local role service_role;
select is((select string_agg(email, ',') from take_emails(1)), 'u11@test.local', 'urgent ones first, even to a deleted account''s address');
select is((select count(*)::int from take_emails()), 3, 'then the rest');
select is((select count(*)::int from take_emails()), 0, 'and none twice');
select finish_email((select id from email_outbox where template = 'support_reply'), false, 'Resend answered 500');
select is((select status::text || '/' || (send_after > now()) from email_outbox where template = 'support_reply'), 'queued/true', 'a failed email is tried again later');
select finish_email((select id from email_outbox where template = 'account_status'), true);
select is((select status::text || payload::text from email_outbox where template = 'account_status'), 'sent{}', 'a sent email forgets its contents');
update email_outbox set status = 'queued', send_after = now();
select unsubscribe(pg_temp.uid('10'));
select is_empty($$ select 1 from email_outbox where template = 'announcement' $$, 'unsubscribing cancels waiting announcements');
reset role;
update platform_settings set value = '1' where key = 'email_daily_limit';
update email_outbox set status = 'sent', sent_at = now() where template = 'account_status';
select is((select count(*)::int from take_emails()), 0, 'the daily limit holds');

select * from finish();
rollback;
