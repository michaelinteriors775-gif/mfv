-- Guests and ordinary users: own data only, and suspension takes effect immediately.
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
select plan(37);

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', '{"full_name":"  Ada  "}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local', jsonb_build_object('name', repeat('x', 300)));
select is((select display_name from profiles where id = '00000000-0000-0000-0000-00000000000a'), 'Ada', 'signing up creates a profile');
select is((select char_length(display_name) from profiles where id = '00000000-0000-0000-0000-00000000000b'), 80, 'an over-long name does not block sign-up');
select is((select count(*) from user_settings)::int + (select count(*) from user_preferences)::int, 4, 'signing up creates settings and preferences');

insert into conversion_history (user_id, tool, file_count) values ('00000000-0000-0000-0000-00000000000b', 'png-to-jpg', 1);
insert into notifications (user_id, kind, title) values ('00000000-0000-0000-0000-00000000000a', 'account', 'Hi A'), ('00000000-0000-0000-0000-00000000000b', 'account', 'Hi B');
insert into transfer_sessions (id, owner_id, method, status, code_hash, file_count, total_bytes, expires_at) values
  ('aaaaaaaaaaaaaaaaaaaaaa', '00000000-0000-0000-0000-00000000000a', 'link', 'ready', repeat('a', 64), 1, 5, now() + interval '1 day'),
  ('bbbbbbbbbbbbbbbbbbbbbb', '00000000-0000-0000-0000-00000000000b', 'link', 'ready', repeat('b', 64), 1, 5, now() + interval '1 day'),
  ('gggggggggggggggggggggg', null, 'link', 'ready', repeat('c', 64), 1, 5, now() + interval '1 day');
insert into transfer_files (transfer_id, fid, name, size) values ('aaaaaaaaaaaaaaaaaaaaaa', 'f1', 'a.txt', 5), ('bbbbbbbbbbbbbbbbbbbbbb', 'f1', 'b.txt', 5), ('gggggggggggggggggggggg', 'f1', 'g.txt', 5);
insert into support_requests (id, user_id, subject) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', 'Help A'), ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', 'Help B');
insert into support_messages (request_id, body, internal) values
  ('00000000-0000-0000-0000-0000000000a1', 'visible', false), ('00000000-0000-0000-0000-0000000000a1', 'staff note', true), ('00000000-0000-0000-0000-0000000000b1', 'other', false);
select throws_ok($$ insert into transfer_sessions (id, method, code_hash, file_count, total_bytes, expires_at) values ('dddddddddddddddddddddd', 'link', repeat('a', 64), 1, 5, now() + interval '1 day') $$, '23505', null, 'two live transfers cannot share a code');

-- Guest
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*)::int from platform_settings), 14, 'a guest sees only public settings');
select throws_ok('select * from profiles', '42501', null, 'a guest cannot read profiles');
select throws_ok('select id from transfer_sessions', '42501', null, 'a guest cannot list transfers');
select throws_ok('select * from admin_members', '42501', null, 'a guest cannot read staff');
select throws_ok($$ select admin_set_user_status('00000000-0000-0000-0000-00000000000b', 'banned', 'because') $$, '42501', null, 'a guest cannot call staff actions');

-- User A
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal2"}', true);
select results_eq('select id::text from profiles', array['00000000-0000-0000-0000-00000000000a'], 'A sees only their own profile');
select results_eq('select title from notifications', array['Hi A'], 'A sees only their own notifications');
select is_empty('select id from conversion_history', 'A cannot see B''s history');
select results_eq('select id from transfer_sessions', array['aaaaaaaaaaaaaaaaaaaaaa'], 'A sees only their own transfers');
select results_eq('select name from transfer_files', array['a.txt'], 'A sees only their own transfer files');
select throws_ok('select code_hash from transfer_sessions', '42501', null, 'A cannot read code hashes, even their own');
select results_eq('select subject from support_requests', array['Help A'], 'A sees only their own support requests');
select results_eq('select body from support_messages', array['visible'], 'A cannot see internal staff notes');
select lives_ok($$ update profiles set display_name = 'Ada L' where id = auth.uid() $$, 'A can rename themself');
select throws_ok($$ update profiles set status = 'active' $$, '42501', null, 'A cannot change their own status');
select is_empty($$ update profiles set display_name = 'hacked' where id = '00000000-0000-0000-0000-00000000000b' returning id $$, 'A cannot rename B');
select lives_ok($$ insert into conversion_history (tool, file_count) values ('merge-pdf', 2) $$, 'A can save history');
select throws_ok($$ insert into conversion_history (user_id, tool, file_count) values ('00000000-0000-0000-0000-00000000000b', 'merge-pdf', 2) $$, '42501', null, 'A cannot write B''s history');
select throws_ok($$ insert into conversion_history (tool, file_count, file_names) values ('merge-pdf', 2, '["secret.pdf"]') $$, '42501', null, 'file names are refused unless switched on');
update user_settings set save_file_names = true;
select lives_ok($$ insert into conversion_history (tool, file_count, file_names) values ('merge-pdf', 2, '["ok.pdf"]') $$, 'file names are saved once switched on');
update user_settings set save_history = false;
select throws_ok($$ insert into conversion_history (tool, file_count) values ('merge-pdf', 2) $$, '42501', null, 'nothing is saved when history is off');
select throws_ok($$ insert into admin_members (user_id, role) values (auth.uid(), 'super_admin') $$, '42501', null, 'A cannot make themself staff');
select throws_ok($$ select admin_set_staff_role(auth.uid(), 'super_admin', 'let me in') $$, '42501', null, 'A cannot call the role function');
select is_empty('select * from my_staff_access()', 'A has no staff access');
select is((select count(*)::int from admin_activity_logs) + (select count(*)::int from security_events) + (select count(*)::int from usage_daily) + (select count(*)::int from admin_members), 0, 'A sees no admin data');
select throws_ok('select * from email_outbox', '42501', null, 'A cannot read the email queue');
select throws_ok($$ select consume_rate_limit('x', 1, 1) $$, '42501', null, 'A cannot touch rate limits');

-- Suspension applies to a session that is already open
reset role;
update profiles set status = 'suspended', status_reason = 'Testing' where id = '00000000-0000-0000-0000-00000000000a';
set local role authenticated;
select results_eq('select status_reason from profiles', array['Testing'], 'a suspended user can see why');
select is((select count(*)::int from notifications) + (select count(*)::int from transfer_sessions) + (select count(*)::int from support_requests), 0, 'a suspended user loses access at once');
select is_empty($$ update profiles set display_name = 'x' returning id $$, 'a suspended user cannot edit');
reset role;
update profiles set status_until = now() - interval '1 minute' where id = '00000000-0000-0000-0000-00000000000a';
set local role authenticated;
select is((select count(*)::int from notifications), 1, 'access returns when a timed suspension ends');

-- Server helpers and deletion
reset role;
select results_eq($$ select consume_rate_limit('t', 2, 86400) from generate_series(1, 3) $$, array[true, true, false], 'the rate limit stops the third of two');
delete from auth.users where id = '00000000-0000-0000-0000-00000000000a';
select is((select count(*)::int from profiles where id = '00000000-0000-0000-0000-00000000000a') + (select count(*)::int from transfer_files where transfer_id = 'aaaaaaaaaaaaaaaaaaaaaa')
  + (select count(*)::int from conversion_history where user_id = '00000000-0000-0000-0000-00000000000a'), 0, 'deleting an account removes its data');

select * from finish();
rollback;
