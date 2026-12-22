-- Accounts: two-step enforcement, the sign-in hooks and the security record.
begin;
create extension if not exists pgtap with schema extensions;
do $$ declare f regprocedure; begin
  for f in select d.objid::regprocedure from pg_depend d join pg_extension e on e.oid = d.refobjid
           where e.extname = 'pgtap' and d.deptype = 'e' and d.classid = 'pg_proc'::regclass loop
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
end $$;
set local search_path = public, extensions;
select plan(22);

insert into auth.users (id, email, encrypted_password) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local', 'hash-1'), ('00000000-0000-0000-0000-00000000000b', 'b@test.local', 'hash-1');

update auth.users set email_confirmed_at = now(), last_sign_in_at = now() where email = 'a@test.local';
select is((select count(*)::int from email_outbox where template = 'welcome'), 1, 'verifying an email queues one welcome email');
select is((select count(*)::int from user_activity where action = 'account.signed_in'), 1, 'signing in is recorded');
update auth.users set raw_user_meta_data = '{"x":1}' where email = 'a@test.local';
select is((select count(*)::int from email_outbox), 1, 'other updates queue nothing');
update auth.users set encrypted_password = 'hash-2' where email = 'a@test.local';
select is((select count(*)::int from notifications where kind = 'security'), 1, 'a password change notifies the user');
select is((select count(*)::int from security_events where kind = 'account.password_changed'), 1, 'and is a security event');
update auth.users set email = 'a2@test.local' where email = 'a@test.local';
select is((select count(*)::int from security_events where kind = 'account.email_changed'), 1, 'an email change is a security event');

-- Two-step sign-in
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal1"}', true);
select cmp_ok((select count(*)::int from notifications), '>', 0, 'without two-step switched on, a password is enough');
reset role;
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values (gen_random_uuid(), '00000000-0000-0000-0000-00000000000a', 'totp', 'unverified', now(), now());
set local role authenticated;
select cmp_ok((select count(*)::int from notifications), '>', 0, 'an unfinished setup does not lock anyone out');
reset role;
update auth.mfa_factors set status = 'verified' where user_id = '00000000-0000-0000-0000-00000000000a';
set local role authenticated;
select is((select count(*)::int from notifications) + (select count(*)::int from user_activity) + (select count(*)::int from user_settings), 0, 'with two-step on, a password alone reads nothing');
select is_empty($$ update profiles set display_name = 'x' returning id $$, 'or changes anything');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal2"}', true);
select cmp_ok((select count(*)::int from notifications), '>', 0, 'after the second step, access is normal');
select throws_ok($$ select hook_access_token('{}') $$, '42501', null, 'users cannot call the sign-in hook');

-- Hooks. Supabase does not let tests act as its auth server, so its access is checked separately below.
reset role;
select is(public.hook_access_token('{"user_id":"00000000-0000-0000-0000-00000000000b","claims":{"aal":"aal1"}}'), '{"claims":{"aal":"aal1"}}'::jsonb, 'an active account gets its session unchanged');
select is(public.hook_before_user_created('{}'), '{}'::jsonb, 'sign-ups are open by default');
select ok(not has_column_privilege('supabase_auth_admin', 'public.profiles', 'display_name', 'select') and not has_table_privilege('supabase_auth_admin', 'public.profiles', 'insert, update, delete'), 'the auth server reads only the account status');
select ok(has_function_privilege('supabase_auth_admin', 'public.hook_access_token(jsonb)', 'execute') and has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute')
  and has_column_privilege('supabase_auth_admin', 'public.profiles', 'status', 'select') and has_column_privilege('supabase_auth_admin', 'public.profiles', 'status_until', 'select') and has_column_privilege('supabase_auth_admin', 'public.profiles', 'id', 'select')
  and has_column_privilege('supabase_auth_admin', 'public.platform_settings', 'key', 'select') and has_column_privilege('supabase_auth_admin', 'public.platform_settings', 'value', 'select'), 'the auth server can run both hooks and read what they need');
select set_eq($$ select tablename::text collate "default" from pg_policies where 'supabase_auth_admin' = any(roles) and schemaname = 'public' and cmd = 'SELECT' $$, array['profiles', 'platform_settings'], 'and Row Level Security lets it see those rows');
reset role;
update platform_settings set value = 'false' where key = 'signups_enabled';
update profiles set status = 'banned' where id = '00000000-0000-0000-0000-00000000000b';
select is(public.hook_before_user_created('{}') -> 'error' ->> 'http_code', '403', 'sign-ups can be switched off');
select is(public.hook_access_token('{"user_id":"00000000-0000-0000-0000-00000000000b","claims":{}}') -> 'error' ->> 'http_code', '403', 'a banned account cannot sign in or renew');
reset role;
update profiles set status = 'suspended', status_until = now() + interval '1 day' where id = '00000000-0000-0000-0000-00000000000b';
select matches(public.hook_access_token('{"user_id":"00000000-0000-0000-0000-00000000000b","claims":{}}') -> 'error' ->> 'message', 'suspended until', 'a suspended account is told until when');
reset role;
update profiles set status_until = now() - interval '1 minute' where id = '00000000-0000-0000-0000-00000000000b';
select ok(public.hook_access_token('{"user_id":"00000000-0000-0000-0000-00000000000b","claims":{}}') ? 'claims', 'an ended suspension lets them back in');
reset role;
select lives_ok($$ delete from auth.users where id = '00000000-0000-0000-0000-00000000000a' $$, 'an account with two-step on can be deleted');

select * from finish();
rollback;
