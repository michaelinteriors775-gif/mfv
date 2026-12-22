-- Platform switches, profile pictures, signed-in devices, notification choices and support categories.
begin;
create extension if not exists pgtap with schema extensions;
do $$ declare f regprocedure; begin
  for f in select d.objid::regprocedure from pg_depend d join pg_extension e on e.oid = d.refobjid
           where e.extname = 'pgtap' and d.deptype = 'e' and d.classid = 'pg_proc'::regclass loop
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
end $$;
set local search_path = public, extensions;
select plan(44);

create function pg_temp.uid(n text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-0000000000' || n)::uuid $$;
create function pg_temp.act_as(n text, aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(n), 'role', 'authenticated', 'aal', aal, 'session_id', pg_temp.uid('a' || right(n, 1)))::text, true) $$;
grant execute on function pg_temp.uid(text), pg_temp.act_as(text, text) to anon, authenticated, service_role;
-- 01 super admin; 03 admin; 10, 11 users. Sessions: a0 is user 10's current one, b0 their other device, a1 belongs to user 11.
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  (pg_temp.uid('01'), 'u01@test.local', now(), '{}'), (pg_temp.uid('03'), 'u03@test.local', now(), '{}'),
  (pg_temp.uid('10'), 'u10@test.local', now(), '{"full_name":"  Ada  ","accepted_terms":"true"}'), (pg_temp.uid('11'), 'u11@test.local', now(), '{}');
insert into admin_members (user_id, role) values (pg_temp.uid('01'), 'super_admin'), (pg_temp.uid('03'), 'admin');
insert into auth.sessions (id, user_id, created_at, updated_at, user_agent) values
  (pg_temp.uid('a0'), pg_temp.uid('10'), now(), now(), 'Test browser'), (pg_temp.uid('b0'), pg_temp.uid('10'), now(), now(), 'Phone'), (pg_temp.uid('a1'), pg_temp.uid('11'), now(), now(), 'Other');

-- Registration
select is((select display_name || '/' || (terms_accepted_at is not null) from profiles where id = pg_temp.uid('10')), 'Ada/true', 'registration keeps the name and when the terms were accepted');
select is((select terms_accepted_at from profiles where id = pg_temp.uid('11')), null, 'and does not claim acceptance that was not given');

-- What guests can see
set local role anon;
select is((select count(*)::int from platform_settings where key in ('maintenance_mode','transfer_enabled','tools_disabled','formats_disabled','max_mb_image','max_mb_pdf','max_mb_doc','max_mb_any','direct_max_mb')), 9, 'the site can read the switches');
select throws_ok('select my_stats()', '42501', null, 'guests have no totals');

-- Who can change them
set local role authenticated;
select pg_temp.act_as('10');
select throws_ok($$ select admin_set_setting('maintenance_mode', 'true', 'Just trying') $$, '42501', null, 'a user cannot pause the site');
select throws_ok('select admin_health()', '42501', null, 'or see system health');
select pg_temp.act_as('03');
select throws_ok($$ select admin_set_setting('tools_disabled', '["merge-pdf"]', 'Broken today') $$, '42501', null, 'an Admin cannot switch off a tool');
select is(admin_overview() ->> 'users_active', '2', 'staff see how many people were active');
select is(jsonb_array_length(admin_health() -> 'jobs'), 2, 'and both scheduled jobs');
select pg_temp.act_as('01');
select lives_ok($$ select admin_set_setting('tools_disabled', '["merge-pdf"]', 'Broken today') $$, 'a Super Admin can');
select throws_ok($$ select admin_set_setting('tools_disabled', '[1]', 'Broken today') $$, '22023', null, 'a list holds names only');
select throws_ok($$ select admin_set_setting('formats_disabled', '["<b>"]', 'Broken today') $$, '22023', null, 'written plainly');
select throws_ok($$ select admin_set_setting('tools_disabled', '"merge-pdf"', 'Broken today') $$, '22023', null, 'and is always a list');
select throws_ok($$ select admin_set_setting('max_mb_pdf', '99999', 'Bigger files') $$, '22023', null, 'an unsafe size is refused');
select throws_ok($$ select admin_set_setting('max_mb_pdf', '1.5', 'Bigger files') $$, '22023', null, 'and so is part of a MB');
select lives_ok($$ select admin_set_setting('max_mb_pdf', '200', 'Smaller files') $$, 'a sensible one is saved');
select is((select count(*)::int from admin_activity_logs where action = 'settings.change'), 2, 'every change is logged');

-- Switches stop new links on the server, not only on screen
select lives_ok($$ select admin_set_setting('transfer_enabled', 'false', 'Abuse today') $$, 'transfers are switched off');
set local role service_role;
select throws_ok($$ select create_transfer(repeat('x', 22), null, 'v', repeat('1', 64), repeat('2', 64), 24, '[{"fid":"f1","name":"a.txt","mime":"text/plain","size":10}]') $$, 'PT503', null, 'so no new link can be made');
set local role authenticated;
select admin_set_setting('transfer_enabled', 'true', 'Abuse is over');
select admin_set_setting('maintenance_mode', 'true', 'Moving servers');
set local role service_role;
select throws_ok($$ select create_transfer(repeat('x', 22), null, 'v', repeat('1', 64), repeat('2', 64), 24, '[{"fid":"f1","name":"a.txt","mime":"text/plain","size":10}]') $$, 'PT503', null, 'maintenance stops them too');
set local role authenticated;
select admin_set_setting('maintenance_mode', 'false', 'All moved');
set local role service_role;
select lives_ok($$ select create_transfer(repeat('x', 22), pg_temp.uid('10'), 'v', repeat('1', 64), repeat('2', 64), 24, '[{"fid":"f1","name":"a.txt","mime":"text/plain","size":10}]') $$, 'and they work again afterwards');

-- Signed-in devices
set local role authenticated;
select pg_temp.act_as('10');
select results_eq('select user_agent, is_current from my_sessions()', $$ values ('Test browser', true), ('Phone', false) $$, 'a person sees their own devices only');
select throws_ok($$ select end_my_session(pg_temp.uid('a1')) $$, 'P0002', null, 'and cannot sign out someone else');
select throws_ok($$ select end_my_session(pg_temp.uid('a0')) $$, '22023', null, 'or this session by mistake');
select lives_ok($$ select end_my_session(pg_temp.uid('b0')) $$, 'they can sign out their phone');
select is((select count(*)::int from my_sessions()), 1, 'which is then gone');
select is((select count(*)::int from user_activity where action = 'account.session_ended'), 1, 'and recorded');

-- Own totals
insert into conversion_history (tool, file_count, bytes_in, status) values ('merge-pdf', 3, 100, 'completed'), ('txt-to-pdf', 1, 50, 'failed');
select is(my_stats() - 'tools', '{"conversions":1,"failed":1,"files":3,"bytes":100,"transfers":1,"links_active":0,"support_open":0}'::jsonb, 'totals count what finished');
select is(jsonb_array_length(my_stats() -> 'tools'), 2, 'with the tools used');
select pg_temp.act_as('11');
select is(my_stats() ->> 'conversions', '0', 'and never include another person');

-- Pictures
select throws_ok($$ update profiles set avatar_path = pg_temp.uid('10') || '/avatar.jpg' where id = auth.uid() $$, '23514', null, 'a profile cannot point at another person''s picture');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('avatars', pg_temp.uid('10') || '/avatar.jpg') $$, '42501', null, 'or upload one for them');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('avatars', auth.uid() || '/other.jpg') $$, '42501', null, 'or store other files');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('avatars', auth.uid() || '/avatar.jpg') $$, 'they can add their own');
select pg_temp.act_as('10');
select is_empty($$ select name from storage.objects where bucket_id = 'avatars' $$, 'which nobody else can open');
set local role anon;
select is_empty($$ select name from storage.objects where bucket_id = 'avatars' $$, 'guests included');
reset role;
select is((select public::text from storage.buckets where id = 'avatars'), 'false', 'the bucket is private');

-- Support categories and choices
set local role authenticated;
select lives_ok($$ select create_support_request('Cannot sign in', 'It says wrong password', 'account') $$, 'a request has a category');
select is((select category from support_requests), 'account', 'which is saved');
select throws_ok($$ select create_support_request('Cannot sign in', 'It says wrong password', 'vip') $$, '22023', null, 'an unknown one is refused');
update user_settings set email_support = false, notify_transfers = false where user_id = auth.uid();
reset role;
delete from email_outbox;
insert into notifications (user_id, kind, title) values (pg_temp.uid('10'), 'transfer', 'Your files were downloaded'), (pg_temp.uid('10'), 'security', 'Your password was changed');
insert into email_outbox (to_user, template) values (pg_temp.uid('10'), 'support_reply'), (pg_temp.uid('10'), 'account_status');
select is((select string_agg(kind, ',') from notifications where user_id = pg_temp.uid('10')), 'security', 'download notices can be switched off, security ones cannot');
select is((select string_agg(template, ',') from email_outbox), 'account_status', 'and so can support emails');

-- A deleted account's picture goes too
select set_config('request.jwt.claims', '', true);
delete from auth.users where id = pg_temp.uid('11');
select ok(exists (select 1 from storage_deletions where storage_key = 'avatars/' || pg_temp.uid('11') || '/avatar.jpg'), 'its picture is queued for deletion');
delete from auth.users where id = pg_temp.uid('10');
select ok(not exists (select 1 from storage_deletions where storage_key like 'avatars/' || pg_temp.uid('10') || '%'), 'nothing is queued when there was none');

select * from finish();
rollback;
