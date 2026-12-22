-- Support requests: people can write only to their own, within limits.
begin;
create extension if not exists pgtap with schema extensions;
do $$ declare f regprocedure; begin
  for f in select d.objid::regprocedure from pg_depend d join pg_extension e on e.oid = d.refobjid
           where e.extname = 'pgtap' and d.deptype = 'e' and d.classid = 'pg_proc'::regclass loop
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
end $$;
set local search_path = public, extensions;
select plan(14);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@test.local'), ('00000000-0000-0000-0000-00000000000b', 'b@test.local');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal1"}', true);
select lives_ok($$ select create_support_request('  Cannot convert  ', 'My file fails every time.') $$, 'a user can ask for help');
select is((select subject || '/' || status from support_requests), 'Cannot convert/open', 'the request is saved tidily and open');
select is((select body from support_messages), 'My file fails every time.', 'with its message');
select throws_ok($$ select create_support_request('Hi', 'My file fails every time.') $$, '22023', null, 'a very short subject is refused');
select throws_ok($$ select create_support_request('Cannot convert', 'help') $$, '22023', null, 'a very short message is refused');
select throws_ok($$ insert into support_requests (user_id, subject) values (auth.uid(), 'Direct write') $$, '42501', null, 'requests cannot be written around the checks');
select lives_ok($$ select reply_support_request((select id from support_requests), 'More detail') $$, 'they can reply');

select set_config('test.req', (select id::text from support_requests), true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$ select reply_support_request(current_setting('test.req')::uuid, 'Let me in') $$, 'P0002', null, 'nobody can reply to someone else''s request');
select is_empty('select * from support_messages', 'or read it');

reset role;
update support_requests set status = 'resolved';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal1"}', true);
select reply_support_request(current_setting('test.req')::uuid, 'Still broken');
select is((select status::text from support_requests), 'open', 'a reply reopens a resolved request');
reset role;
update support_requests set status = 'closed';
set local role authenticated;
select throws_ok($$ select reply_support_request(current_setting('test.req')::uuid, 'One more thing') $$, '22023', null, 'a closed request takes no replies');
select create_support_request('Request ' || n, 'A long enough message') from generate_series(2, 5) n;
select throws_ok($$ select create_support_request('Request 6', 'A long enough message') $$, '54000', null, 'the sixth request in a day is refused');

reset role;
update profiles set status = 'suspended' where id = '00000000-0000-0000-0000-00000000000b';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated","aal":"aal1"}', true);
select throws_ok($$ select create_support_request('Let me back', 'I was suspended by mistake') $$, '42501', null, 'a suspended account cannot post');
set local role anon;
select throws_ok($$ select create_support_request('A guest', 'Not signed in at all') $$, '42501', null, 'neither can a guest');

select * from finish();
rollback;
