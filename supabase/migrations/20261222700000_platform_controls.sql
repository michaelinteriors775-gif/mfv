-- Platform controls, profile pictures, signed-in devices, notification choices and support categories.

-- ---------- Switches the Super Admin can change without a new release ----------
insert into public.platform_settings (key, value, is_public, description) values
  ('maintenance_mode', 'false', true, 'Pauses converting and new transfers. Links already shared keep working'),
  ('transfer_enabled', 'true',  true, 'Allow new MFV transfers. Links already shared keep working'),
  ('tools_disabled',   '[]',    true, 'Tools that are switched off'),
  ('formats_disabled', '[]',    true, 'File types the tools do not accept'),
  ('max_mb_image',     '100',   true, 'Largest image to convert, in MB'),
  ('max_mb_pdf',       '300',   true, 'Largest PDF to convert, in MB'),
  ('max_mb_doc',       '60',    true, 'Largest document to convert, in MB'),
  ('max_mb_any',       '500',   true, 'Largest file for tools that take any type, in MB'),
  ('direct_max_mb',    '2048',  true, 'Largest direct transfer, in MB. Files are held in the receiving browser''s memory');

create or replace function private.guard_setting() returns trigger language plpgsql set search_path = '' as $$
declare h jsonb; bad boolean := false;
begin
  if new.key = 'transfer_expiry_hours' then
    bad := jsonb_array_length(new.value) not between 1 and 6;
    for h in select e from jsonb_array_elements(new.value) e loop
      if jsonb_typeof(h) <> 'number' then bad := true;
      elsif h::numeric % 1 <> 0 or h::numeric not between 1 and 168 then bad := true;
      end if;
    end loop;
    if bad then raise exception 'Use 1 to 6 whole numbers of hours, from 1 to 168' using errcode = '22023'; end if;
  elsif new.key in ('tools_disabled', 'formats_disabled') then
    for h in select e from jsonb_array_elements(new.value) e loop
      if jsonb_typeof(h) <> 'string' or (h #>> '{}') !~ '^[a-z0-9-]{1,60}$' then bad := true; end if;
    end loop;
    if bad then raise exception 'Use short names in small letters' using errcode = '22023'; end if;
  elsif new.key like 'max\_mb\_%' or new.key = 'direct_max_mb' then
    if new.value::numeric % 1 <> 0 or new.value::numeric not between 1 and 4096 then
      raise exception 'Use a whole number of MB, from 1 to 4096' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

-- The site hides these features. This is what actually stops new cloud links.
create function private.guard_new_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.platform_settings where (key = 'transfer_enabled' and value = 'false'::jsonb) or (key = 'maintenance_mode' and value = 'true'::jsonb)) then
    raise exception 'New transfers are paused at the moment. Please try again later.' using errcode = 'PT503';
  end if;
  return new;
end $$;
create trigger guard_new_link before insert on public.transfer_sessions for each row when (new.method = 'link') execute function private.guard_new_link();

-- ---------- Registration ----------
alter table public.profiles add column terms_accepted_at timestamptz;

create or replace function private.on_user_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name, terms_accepted_at)
  values (new.id, nullif(left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), 80), ''),
    case when new.raw_user_meta_data ->> 'accepted_terms' = 'true' then now() end);
  insert into public.user_preferences (user_id) values (new.id);
  insert into public.user_settings (user_id) values (new.id);
  insert into public.user_activity (user_id, action) values (new.id, 'account.created');
  return new;
end $$;

-- ---------- Notification choices ----------
alter table public.user_settings
  add column notify_transfers boolean not null default true,
  add column email_support boolean not null default true;
grant update (notify_transfers, email_support) on public.user_settings to authenticated;

create function private.respect_choices() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'notifications' then
    if exists (select 1 from public.user_settings where user_id = new.user_id and not notify_transfers) then return null; end if;
  elsif exists (select 1 from public.user_settings where user_id = new.to_user and not email_support) then return null;
  end if;
  return new;
end $$;
create trigger respect_choices before insert on public.notifications for each row when (new.kind = 'transfer') execute function private.respect_choices();
create trigger respect_choices before insert on public.email_outbox for each row when (new.template = 'support_reply') execute function private.respect_choices();

-- ---------- Profile pictures: a private bucket with one small picture per person ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 262144, array['image/jpeg']) on conflict (id) do nothing;

create policy "mfv avatar: read own"    on storage.objects for select to authenticated using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg' and (select private.is_active()));
create policy "mfv avatar: add own"     on storage.objects for insert to authenticated with check (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg' and (select private.is_active()));
create policy "mfv avatar: replace own" on storage.objects for update to authenticated using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg' and (select private.is_active()))
  with check (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');
create policy "mfv avatar: remove own"  on storage.objects for delete to authenticated using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg' and (select private.is_active()));

alter table public.profiles add constraint avatar_is_own check (avatar_path is null or avatar_path = id::text || '/avatar.jpg');

-- Storage files must be deleted through its API, so a deleted account's picture joins the same queue as link files.
create function private.queue_avatar_deletion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'avatars' and name = old.id::text || '/avatar.jpg') then
    insert into public.storage_deletions (storage_key, uploads_until) values ('avatars/' || old.id || '/avatar.jpg', now()) on conflict (storage_key) do nothing;
  end if;
  return null;
end $$;
create trigger queue_avatar_deletion after delete on public.profiles for each row execute function private.queue_avatar_deletion();

-- ---------- Signed-in devices ----------
create function public.my_sessions() returns table (id uuid, created_at timestamptz, last_used timestamptz, user_agent text, is_current boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query select s.id, s.created_at, coalesce(s.refreshed_at at time zone 'utc', s.created_at), left(s.user_agent, 300), s.id::text = coalesce(auth.jwt() ->> 'session_id', '')
    from auth.sessions s where s.user_id = auth.uid() and (s.not_after is null or s.not_after > now()) order by 5 desc, 3 desc limit 20;
end $$;

create function public.end_my_session(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_id::text = coalesce(auth.jwt() ->> 'session_id', '') then raise exception 'Use Sign out to end this session' using errcode = '22023'; end if;
  delete from auth.sessions where id = p_id and user_id = auth.uid();
  if not found then raise exception 'That device is already signed out' using errcode = 'P0002'; end if;
  insert into public.user_activity (user_id, action) values (auth.uid(), 'account.session_ended');
end $$;

-- ---------- A person's own totals ----------
create function public.my_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select jsonb_build_object(
      'conversions', count(*) filter (where c.status = 'completed'), 'failed', count(*) filter (where c.status = 'failed'),
      'files', coalesce(sum(c.file_count) filter (where c.status = 'completed'), 0), 'bytes', coalesce(sum(c.bytes_in) filter (where c.status = 'completed'), 0))
      from public.conversion_history c where c.user_id = auth.uid())
    || jsonb_build_object(
      'tools', coalesce((select jsonb_agg(jsonb_build_object('tool', t.tool, 'count', t.n, 'last', t.last) order by t.last desc) from
        (select tool, count(*) n, max(created_at) last from public.conversion_history where user_id = auth.uid() group by tool order by 3 desc limit 6) t), '[]'),
      'transfers', (select count(*) from public.transfer_sessions where owner_id = auth.uid()),
      'links_active', (select count(*) from public.transfer_sessions where owner_id = auth.uid() and method = 'link' and status = 'ready' and expires_at > now()),
      'support_open', (select count(*) from public.support_requests where user_id = auth.uid() and status in ('open', 'pending')));
end $$;

-- ---------- Support categories ----------
alter table public.support_requests add column category text not null default 'general'
  check (category in ('general', 'conversion', 'transfer', 'account', 'privacy', 'bug'));

drop function public.create_support_request(text, text);
create function public.create_support_request(p_subject text, p_body text, p_category text default 'general') returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(p_category, '') not in ('general', 'conversion', 'transfer', 'account', 'privacy', 'bug') then raise exception 'Choose a category' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_subject, ''))) not between 3 and 200 then raise exception 'The subject must be 3 to 200 characters' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 10 and 5000 then raise exception 'The message must be 10 to 5,000 characters' using errcode = '22023'; end if;
  if not public.consume_rate_limit('support-new:' || auth.uid(), 5, 86400) then
    raise exception 'You can open 5 requests a day. Add to an existing one, or try again tomorrow' using errcode = '54000';
  end if;
  insert into public.support_requests (user_id, subject, category) values (auth.uid(), trim(p_subject), p_category) returning id into rid;
  insert into public.support_messages (request_id, author_id, body) values (rid, auth.uid(), trim(p_body));
  return rid;
end $$;

-- ---------- Admin totals and system health ----------
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff('analytics.read');
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'users_new', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    -- A session in use renews itself about once an hour, so this counts people seen in the last day.
    'users_active', (select count(distinct s.user_id) from auth.sessions s where coalesce(s.refreshed_at at time zone 'utc', s.created_at) > now() - interval '24 hours'),
    'users_suspended', (select count(*) from public.profiles where status = 'suspended' and (status_until is null or status_until > now())),
    'users_banned', (select count(*) from public.profiles where status = 'banned'),
    'users_blocked', (select count(*) from public.profiles where status = 'banned' or (status = 'suspended' and (status_until is null or status_until > now()))),
    'conversions', (select coalesce(sum(count), 0) from public.usage_daily where metric = 'conversions'),
    'conversions_failed', (select coalesce(sum(count), 0) from public.usage_daily where metric = 'conversions_failed'),
    'transfers', (select coalesce(sum(count), 0) from public.usage_daily where metric in ('direct_completed', 'transfers_ready')),
    'links_active', (select count(*) from public.transfer_sessions where method = 'link' and status = 'ready' and expires_at > now()),
    'links_uploading', (select count(*) from public.transfer_sessions where status = 'uploading' and expires_at > now()),
    'storage_used', private.storage_used(),
    'storage_cap', (private.setting_number('storage_cap_gb', 8) * 1073741824)::bigint,
    'deletions_late', (select count(*) from public.storage_deletions where attempts > 3),
    'support_open', (select count(*) from public.support_requests where status = 'open'),
    'emails_queued', (select count(*) from public.email_outbox where status in ('queued', 'sending')),
    'emails_failed', (select count(*) from public.email_outbox where status = 'failed' and created_at > now() - interval '7 days'));
end $$;

create function public.admin_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff('analytics.read');
  return jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'jobs_connected', exists (select 1 from vault.secrets where name = 'mfv_project_url'),
    'jobs', coalesce((select jsonb_agg(jsonb_build_object('name', j.jobname, 'last', r.start_time, 'status', r.status) order by j.jobname)
      from cron.job j left join lateral (select d.start_time, d.status from cron.job_run_details d where d.jobid = j.jobid order by d.runid desc limit 1) r on true
      where j.jobname in ('mfv-jobs', 'mfv-retention')), '[]'),
    'deletions_waiting', (select count(*) from public.storage_deletions where next_try <= now()),
    'deletions_late', (select count(*) from public.storage_deletions where attempts > 3),
    'emails_waiting', (select count(*) from public.email_outbox where status in ('queued', 'sending') and send_after <= now()),
    'emails_failed', (select count(*) from public.email_outbox where status = 'failed' and created_at > now() - interval '7 days'));
end $$;

-- ---------- Who may call what ----------
revoke all on function public.my_sessions(), public.end_my_session(uuid), public.my_stats(), public.create_support_request(text, text, text), public.admin_health(),
  private.guard_new_link(), private.respect_choices(), private.queue_avatar_deletion() from public, anon, authenticated, service_role;
grant execute on function public.my_sessions(), public.end_my_session(uuid), public.my_stats(), public.create_support_request(text, text, text), public.admin_health() to authenticated;
