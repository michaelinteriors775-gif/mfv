-- MFV Transfer: cloud links. Files sit in Cloudflare R2; this keeps the records, enforces every limit and
-- decides which stored files must be deleted. Only the server functions can call most of it.
-- Errors with a PTnnn code reach the caller as HTTP status nnn with the message shown here.

-- ---------- Stored files waiting to be deleted ----------
-- A file is "stored" while its row has a storage_key. Clearing the key or deleting the row, for any reason
-- (expiry, removal, a deleted account), queues the file here, so nothing is left behind.
create table public.storage_deletions (
  storage_key   text primary key,
  size          bigint not null default 0,         -- still counts towards the storage cap until deleted
  uploads_until timestamptz not null,              -- the upload address works until then, so delete once more after it
  next_try      timestamptz not null default now(),
  attempts      int not null default 0
);
create index storage_deletions_next_idx on public.storage_deletions (next_try);
alter table public.storage_deletions enable row level security;
revoke all on public.storage_deletions from anon, authenticated, service_role, public;

create function private.queue_storage_deletion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.storage_key is not null then
    insert into public.storage_deletions (storage_key, size, uploads_until)
    values (old.storage_key, old.size, coalesce((select created_at from public.transfer_sessions where id = old.transfer_id), now()) + interval '65 minutes')
    on conflict (storage_key) do nothing;
  end if;
  return null;
end $$;
create trigger queue_deleted_file after delete on public.transfer_files for each row execute function private.queue_storage_deletion();
create trigger queue_cleared_file after update of storage_key on public.transfer_files for each row
  when (old.storage_key is distinct from new.storage_key) execute function private.queue_storage_deletion();

create function private.storage_used() returns bigint
language sql stable security definer set search_path = '' as $$
  select (coalesce((select sum(size) from public.transfer_files where storage_key is not null), 0)
        + coalesce((select sum(size) from public.storage_deletions), 0))::bigint;
$$;

create function private.setting_number(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::numeric from public.platform_settings where key = p_key and jsonb_typeof(value) = 'number'), p_default);
$$;

-- ---------- Creating a link ----------
create function public.create_transfer(p_id text, p_owner uuid, p_who text, p_code_hash text, p_token_hash text, p_hours int, p_files jsonb) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  max_files int := private.setting_number('transfer_max_files', 20);
  max_mb    numeric := private.setting_number('transfer_max_mb', 100);
  per_hour  int := private.setting_number('transfer_per_hour', 10);
  n int; total bigint; ends timestamptz := now() + make_interval(hours => p_hours);
begin
  if p_owner is not null and not private.account_ok(p_owner) then raise exception 'Your account can''t create links at the moment.' using errcode = 'PT403'; end if;
  n := case when jsonb_typeof(p_files) = 'array' then jsonb_array_length(p_files) else 0 end;
  if n = 0 then raise exception 'Choose at least one file.' using errcode = 'PT400'; end if;
  if n > max_files then raise exception 'Up to % files per cloud transfer.', max_files using errcode = 'PT400'; end if;
  if exists (select 1 from jsonb_array_elements(p_files) f where jsonb_typeof(f -> 'size') is distinct from 'number' or (f ->> 'size')::numeric <= 0 or (f ->> 'size')::numeric % 1 <> 0) then
    raise exception 'Every file must have a size greater than 0 bytes.' using errcode = 'PT400';
  end if;
  if (select sum((f ->> 'size')::numeric) from jsonb_array_elements(p_files) f) > max_mb * 1048576 then
    raise exception 'Cloud transfers are limited to % MB. Use a direct transfer for larger files.', max_mb using errcode = 'PT413';
  end if;
  select sum((f ->> 'size')::bigint) into total from jsonb_array_elements(p_files) f;
  if not coalesce((select value @> to_jsonb(p_hours) from public.platform_settings where key = 'transfer_expiry_hours'), p_hours in (1, 24)) then
    raise exception 'Choose one of the expiry times shown.' using errcode = 'PT400';
  end if;
  if not public.consume_rate_limit('transfer:' || p_who, per_hour, 3600) or (p_owner is not null and not public.consume_rate_limit('transfer:' || p_owner, per_hour, 3600)) then
    raise exception 'Upload limit reached: up to % cloud transfers an hour. Try a direct transfer, or try again later.', per_hour using errcode = 'PT429';
  end if;
  -- One at a time from here, so simultaneous uploads cannot pass the cap together.
  perform pg_advisory_xact_lock(hashtext('mfv.storage'));
  if private.storage_used() + total > private.setting_number('storage_cap_gb', 8) * 1073741824 then
    raise exception 'MFV’s temporary storage is full right now. Use a direct transfer, or try again later.' using errcode = 'PT507';
  end if;
  insert into public.transfer_sessions (id, owner_id, method, status, code_hash, owner_token_hash, file_count, total_bytes, expires_at)
  values (p_id, p_owner, 'link', 'uploading', p_code_hash, p_token_hash, n, total, ends);
  insert into public.transfer_files (transfer_id, fid, name, size, mime, storage_key)
  select p_id, f ->> 'fid', f ->> 'name', (f ->> 'size')::bigint, f ->> 'mime', 't/' || p_id || '/' || (f ->> 'fid') from jsonb_array_elements(p_files) f;
  perform public.track_usage('transfers_created');
  return ends;
end $$;

-- Makes a link live. The server function has already checked that every file arrived.
create function public.complete_transfer(p_id text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t public.transfer_sessions;
begin
  update public.transfer_sessions set status = 'ready' where id = p_id and status = 'uploading' and expires_at > now() returning * into t;
  if t.id is null then return false; end if;
  perform public.track_usage('transfers_ready');
  perform public.track_usage('files_uploaded', '', t.file_count);
  perform public.track_usage('bytes_uploaded', '', t.total_bytes);
  return true;
end $$;

-- ---------- Downloading ----------
-- Counts the download and returns where the files are, in one step, so the limit cannot be passed by asking twice at once.
create function public.issue_download(p_id text, p_fid text default null) returns table (fid text, name text, size bigint, mime text, storage_key text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare t public.transfer_sessions; max_downloads int := private.setting_number('transfer_max_downloads', 50); total bigint;
begin
  select * into t from public.transfer_sessions s where s.id = p_id for update;
  if t.id is null or t.status not in ('uploading', 'ready') or t.expires_at <= now() or (t.owner_id is not null and not private.account_ok(t.owner_id)) then
    raise exception 'This link has expired or was removed by the sender. Files are deleted automatically when a link expires.' using errcode = 'PT410';
  end if;
  if t.status = 'uploading' then raise exception 'The sender is still uploading these files. Try again in a moment.' using errcode = 'PT409'; end if;
  if t.downloads >= max_downloads then raise exception 'This link has reached its download limit (%).', max_downloads using errcode = 'PT429'; end if;
  select sum(f.size) into total from public.transfer_files f where f.transfer_id = p_id and (p_fid is null or f.fid = p_fid);
  if total is null then raise exception 'File not found in this transfer.' using errcode = 'PT404'; end if;
  update public.transfer_sessions s set downloads = s.downloads + 1 where s.id = p_id;
  perform public.track_usage('downloads');
  perform public.track_usage('bytes_download_issued', '', total);
  if t.downloads = 0 and t.owner_id is not null then
    insert into public.notifications (user_id, kind, title, body, link)
    values (t.owner_id, 'transfer', 'Your files were downloaded', 'Someone opened a link you shared for the first time.', '#/account/transfers');
  end if;
  return query select f.fid, f.name, f.size, f.mime, f.storage_key from public.transfer_files f where f.transfer_id = p_id and (p_fid is null or f.fid = p_fid) order by f.fid;
end $$;

-- ---------- Ending a link ----------
-- Stops the link at once and queues its files for deletion. What stays in the sender's history follows their privacy settings.
create function public.end_transfer(p_id text, p_status public.transfer_status) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t public.transfer_sessions; keep_history boolean; keep_names boolean;
begin
  if p_status in ('uploading', 'ready') then raise exception 'Not an end status' using errcode = '22023'; end if;
  update public.transfer_sessions set status = p_status, ended_at = now(), code_hash = null, owner_token_hash = null
  where id = p_id and status in ('uploading', 'ready') returning * into t;
  if t.id is null then return false; end if;
  perform public.track_usage('transfers_' || p_status);
  select s.save_history, s.save_file_names into keep_history, keep_names from public.user_settings s where s.user_id = t.owner_id;
  if t.owner_id is not null and coalesce(keep_history, false) and coalesce(keep_names, false) then
    update public.transfer_files set storage_key = null where transfer_id = p_id;
  else
    delete from public.transfer_files where transfer_id = p_id;
  end if;
  if t.owner_id is not null and not coalesce(keep_history, false) then delete from public.transfer_sessions where id = p_id; end if;
  return true;
end $$;

create function private.expire_transfers() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select id, status, expires_at from public.transfer_sessions
    where status in ('uploading', 'ready') and (expires_at <= now() or (status = 'uploading' and created_at <= now() - interval '65 minutes')) order by expires_at limit 500
  loop
    if public.end_transfer(r.id, case when r.status = 'uploading' then 'failed' else 'expired' end::public.transfer_status) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------- Working through the deletion queue ----------
create function public.take_storage_deletions(p_limit int default 50) returns setof text
language sql security definer set search_path = '' as $$
  update public.storage_deletions d set attempts = d.attempts + 1, next_try = now() + make_interval(mins => least(60, 2 ^ least(d.attempts + 1, 6))::int)
  where d.storage_key in (select q.storage_key from public.storage_deletions q where q.next_try <= now() order by q.next_try limit least(greatest(p_limit, 1), 200) for update skip locked)
  returning d.storage_key;
$$;

create function public.finish_storage_deletions(p_keys text[]) returns void
language sql security definer set search_path = '' as $$
  delete from public.storage_deletions where storage_key = any (p_keys) and uploads_until <= now();
  update public.storage_deletions set size = 0, attempts = 0, next_try = uploads_until where storage_key = any (p_keys);
$$;

-- ---------- Direct transfers, for a signed-in sender's history ----------
create function public.record_direct_transfer(p_files int, p_bytes bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not private.may_save_history(false) then return; end if;
  if not public.consume_rate_limit('direct:' || auth.uid(), 100, 3600) then return; end if;
  insert into public.transfer_sessions (id, owner_id, method, status, file_count, total_bytes, expires_at, ended_at)
  values (left(replace(gen_random_uuid()::text, '-', ''), 22), auth.uid(), 'direct', 'completed', p_files, p_bytes, now() + interval '1 second', now());
end $$;

-- ---------- Schedule ----------
-- Expiry runs inside the database. Deleting stored files needs the "jobs" function, which is called only when there is work.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

-- The key the database shows to the "jobs" function. Made here, so nobody has to copy it around.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'mfv_jobs_key') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'mfv_jobs_key', 'Lets the schedule call the jobs function');
  end if;
end $$;

create function public.check_jobs_key(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select char_length(coalesce(p_key, '')) = 64 and exists (select 1 from vault.decrypted_secrets where name = 'mfv_jobs_key' and decrypted_secret = p_key);
$$;

-- Run once per project, in the SQL Editor: select private.set_project_url('https://PROJECT-ID.supabase.co');
create function private.set_project_url(p_url text) returns text
language plpgsql security definer set search_path = '' as $$
declare sid uuid; u text := rtrim(trim(p_url), '/');
begin
  if u is null or u !~ '^https://[a-z0-9]{20}\.supabase\.co$' then raise exception 'Use the project address, like https://abcdefghijklmnopqrst.supabase.co' using errcode = '22023'; end if;
  select id into sid from vault.secrets where name = 'mfv_project_url';
  if sid is null then perform vault.create_secret(u, 'mfv_project_url', 'Address of this project'); else perform vault.update_secret(sid, u); end if;
  return 'Saved. Cleanup will run every 5 minutes.';
end $$;

create function private.run_jobs() returns void
language plpgsql security definer set search_path = '' as $$
declare u text; k text;
begin
  perform private.expire_transfers();
  if not exists (select 1 from public.storage_deletions where next_try <= now()) then return; end if;
  select decrypted_secret into u from vault.decrypted_secrets where name = 'mfv_project_url';
  select decrypted_secret into k from vault.decrypted_secrets where name = 'mfv_jobs_key';
  if u is null or k is null then return; end if;
  perform net.http_post(url := u || '/functions/v1/jobs', body := '{}'::jsonb, headers := jsonb_build_object('content-type', 'application/json', 'x-mfv-jobs-key', k), timeout_milliseconds := 25000);
end $$;

select cron.schedule('mfv-jobs', '*/5 * * * *', 'select private.run_jobs()');
select cron.schedule('mfv-retention', '17 4 * * *', 'select public.purge_old_records()');

-- ---------- Who may call what ----------
revoke all on function public.create_transfer(text, uuid, text, text, text, int, jsonb), public.complete_transfer(text), public.issue_download(text, text), public.end_transfer(text, public.transfer_status),
  public.take_storage_deletions(int), public.finish_storage_deletions(text[]), public.check_jobs_key(text), public.record_direct_transfer(int, bigint),
  private.queue_storage_deletion(), private.storage_used(), private.setting_number(text, numeric), private.expire_transfers(), private.set_project_url(text), private.run_jobs()
  from public, anon, authenticated, service_role;
grant execute on function public.create_transfer(text, uuid, text, text, text, int, jsonb), public.complete_transfer(text), public.issue_download(text, text), public.end_transfer(text, public.transfer_status),
  public.take_storage_deletions(int), public.finish_storage_deletions(text[]), public.check_jobs_key(text) to service_role;
grant execute on function public.record_direct_transfer(int, bigint) to authenticated;
