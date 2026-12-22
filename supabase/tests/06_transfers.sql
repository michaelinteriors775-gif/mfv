-- Cloud links: limits, downloads, expiry, and making sure stored files are always deleted.
begin;
create extension if not exists pgtap with schema extensions;
do $$ declare f regprocedure; begin
  for f in select d.objid::regprocedure from pg_depend d join pg_extension e on e.oid = d.refobjid
           where e.extname = 'pgtap' and d.deptype = 'e' and d.classid = 'pg_proc'::regclass loop
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
end $$;
set local search_path = public, extensions;
select plan(37);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@test.local'), ('00000000-0000-0000-0000-00000000000b', 'b@test.local');
-- Shortcuts: make a link called x (22 letters) with one file of a given size.
create function pg_temp.fs(size text) returns jsonb language sql as $$ select ('[{"fid":"f1","name":"a.txt","mime":"text/plain","size":' || size || '}]')::jsonb $$;
create function pg_temp.mk(x text, own uuid default null, who text default 'visitor', size text default '1000', hours int default 24) returns timestamptz language sql as $$
  select public.create_transfer(repeat(x, 22), own, who, md5(x) || md5(x), repeat('b', 64), hours, pg_temp.fs(size)) $$;
grant execute on function pg_temp.fs(text), pg_temp.mk(text, uuid, text, text, int) to service_role, authenticated, anon;

-- Creating
set local role service_role;
select pg_temp.mk('a');
select ok((select expires_at between now() + interval '23 hours' and now() + interval '25 hours' from transfer_sessions where id = repeat('a', 22)), 'a guest link is created and expires when asked');
select is((select status || '/' || file_count || '/' || total_bytes from transfer_sessions where id = repeat('a', 22)), 'uploading/1/1000', 'it starts as uploading');
select is((select storage_key from transfer_files where transfer_id = repeat('a', 22)), 't/' || repeat('a', 22) || '/f1', 'its file has a private storage key');
select throws_ok($$ select pg_temp.mk('b', size => '0') $$, 'PT400', null, 'an empty file is refused');
select throws_ok($$ select pg_temp.mk('b', size => '-5') $$, 'PT400', null, 'a negative size is refused');
select throws_ok($$ select pg_temp.mk('b', size => '"9"') $$, 'PT400', null, 'a size that is not a number is refused');
select throws_ok($$ select pg_temp.mk('b', size => '104857601') $$, 'PT413', null, 'one byte over the limit is refused');
select throws_ok($$ select pg_temp.mk('b', hours => 500) $$, 'PT400', null, 'an expiry that is not offered is refused');
select throws_ok($$ select create_transfer(repeat('b', 22), null, 'v', repeat('c', 64), repeat('b', 64), 24, '[]') $$, 'PT400', null, 'no files is refused');
select throws_ok($$ select create_transfer(repeat('b', 22), null, 'v', repeat('c', 64), repeat('b', 64), 24, (select jsonb_agg(jsonb_build_object('fid', 'f' || n, 'name', 'x', 'size', 1)) from generate_series(1, 21) n)) $$, 'PT400', null, 'too many files is refused');
select throws_ok($$ select create_transfer(repeat('b', 22), null, 'v', md5('a') || md5('a'), repeat('b', 64), 24, pg_temp.fs('1')) $$, '23505', null, 'two live links cannot share a code');

-- Downloading
select throws_ok($$ select * from issue_download(repeat('a', 22)) $$, 'PT409', null, 'nothing can be downloaded before the upload is finished');
select ok(complete_transfer(repeat('a', 22)), 'the link goes live');
select ok(not complete_transfer(repeat('a', 22)), 'only once');
select results_eq($$ select name, size from issue_download(repeat('a', 22)) $$, $$ values ('a.txt', 1000::bigint) $$, 'a download returns the file');
select is((select downloads from transfer_sessions where id = repeat('a', 22)), 1, 'and is counted');
select throws_ok($$ select * from issue_download(repeat('a', 22), 'zz') $$, 'PT404', null, 'an unknown file is refused');
update transfer_sessions set downloads = 50 where id = repeat('a', 22);
select throws_ok($$ select * from issue_download(repeat('a', 22)) $$, 'PT429', null, 'the download limit holds');

-- Ending
select ok(end_transfer(repeat('a', 22), 'revoked'), 'the sender removes the link');
select throws_ok($$ select * from issue_download(repeat('a', 22)) $$, 'PT410', null, 'it stops working at once');
select is_empty($$ select 1 from transfer_files where transfer_id = repeat('a', 22) $$, 'a guest''s file names are forgotten');
select results_eq($$ select * from take_storage_deletions() $$, array['t/' || repeat('a', 22) || '/f1'], 'and the stored file is queued for deletion');
select is_empty($$ select * from take_storage_deletions() $$, 'two workers do not take the same file');
select finish_storage_deletions(array['t/' || repeat('a', 22) || '/f1']);
reset role;
select is((select next_try = uploads_until and size = 0 from storage_deletions), true, 'it is deleted once more after the upload address runs out');
update storage_deletions set uploads_until = now() - interval '1 minute';
select finish_storage_deletions(array['t/' || repeat('a', 22) || '/f1']);
select is_empty('select 1 from storage_deletions', 'then leaves the queue');

-- Signed-in senders
select pg_temp.mk('c', '00000000-0000-0000-0000-00000000000a');
select complete_transfer(repeat('c', 22));
select issue_download(repeat('c', 22));
select issue_download(repeat('c', 22));
select is((select count(*)::int from notifications where kind = 'transfer' and user_id = '00000000-0000-0000-0000-00000000000a'), 1, 'the sender hears about the first download only');
update transfer_sessions set created_at = now() - interval '2 days', expires_at = now() - interval '1 minute' where id = repeat('c', 22);
select pg_temp.mk('d', '00000000-0000-0000-0000-00000000000a');
update transfer_sessions set created_at = now() - interval '2 hours' where id = repeat('d', 22);
select is(private.expire_transfers(), 2, 'expired links and unfinished uploads are ended');
select set_eq($$ select status::text from transfer_sessions where owner_id is not null $$, array['expired', 'failed'], 'and stay in the sender''s history');
select is((select count(*)::int from storage_deletions), 2, 'with their files queued');
update user_settings set save_history = false where user_id = '00000000-0000-0000-0000-00000000000a';
select pg_temp.mk('e', '00000000-0000-0000-0000-00000000000a');
select end_transfer(repeat('e', 22), 'cancelled');
select is_empty($$ select 1 from transfer_sessions where id = repeat('e', 22) $$, 'with history off, nothing is kept');
select pg_temp.mk('f', '00000000-0000-0000-0000-00000000000b', 'other');
delete from auth.users where id = '00000000-0000-0000-0000-00000000000b';
select ok(exists (select 1 from storage_deletions where storage_key = 't/' || repeat('f', 22) || '/f1'), 'deleting an account also deletes its stored files');
update profiles set status = 'suspended' where id = '00000000-0000-0000-0000-00000000000a';
select throws_ok($$ select pg_temp.mk('g', '00000000-0000-0000-0000-00000000000a', 'third') $$, 'PT403', null, 'a suspended account cannot create links');
update profiles set status = 'active' where id = '00000000-0000-0000-0000-00000000000a';

-- Caps
update platform_settings set value = '0.00001' where key = 'storage_cap_gb';
select throws_ok($$ select pg_temp.mk('h', who => 'fourth', size => '20000') $$, 'PT507', null, 'new links stop when storage is full');
update platform_settings set value = '8' where key = 'storage_cap_gb';
select consume_rate_limit('transfer:busy', 10, 3600) from generate_series(1, 10);
select throws_ok($$ select pg_temp.mk('h', who => 'busy') $$, 'PT429', null, 'the hourly limit holds');

-- Direct transfers and access
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated","aal":"aal1"}', true);
select record_direct_transfer(2, 500);
select is_empty($$ select 1 from transfer_sessions where method = 'direct' $$, 'with history off, direct transfers are not saved');
update user_settings set save_history = true where user_id = auth.uid();
select record_direct_transfer(2, 500);
select is((select status || '/' || file_count || '/' || total_bytes from transfer_sessions where method = 'direct'), 'completed/2/500', 'with history on, they are');
reset role;
select ok(not check_jobs_key('') and not check_jobs_key(null) and not check_jobs_key(repeat('0', 64))
  and check_jobs_key((select decrypted_secret from vault.decrypted_secrets where name = 'mfv_jobs_key')), 'only the right key starts the cleanup job');

select * from finish();
rollback;
