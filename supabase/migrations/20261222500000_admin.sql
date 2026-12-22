-- MFV admin app: what staff can look up and do. As before, each action checks the permission, makes the change
-- and writes the audit entry in one transaction. Also the queue for emails that are not sent by Supabase Auth.

insert into public.platform_settings (key, value, is_public, description) values
  ('email_daily_limit', '80', false, 'Queued emails sent in any 24 hours. Leaves room for sign-up and reset emails within Resend''s daily allowance');

-- Expiry choices drive real deadlines, so a typing mistake must not get through.
create function private.guard_setting() returns trigger language plpgsql set search_path = '' as $$
declare h jsonb; bad boolean := false;
begin
  if new.key <> 'transfer_expiry_hours' then return new; end if;
  bad := jsonb_array_length(new.value) not between 1 and 6;
  for h in select e from jsonb_array_elements(new.value) e loop
    if jsonb_typeof(h) <> 'number' then bad := true;
    elsif h::numeric % 1 <> 0 or h::numeric not between 1 and 168 then bad := true;
    end if;
  end loop;
  if bad then raise exception 'Use 1 to 6 whole numbers of hours, from 1 to 168' using errcode = '22023'; end if;
  return new;
end $$;
create trigger guard_setting before update on public.platform_settings for each row execute function private.guard_setting();

-- File names can be private. Staff see that a transfer exists and its size; only its owner can read the names.
drop policy "files of visible transfers" on public.transfer_files;
create policy "files of own transfers" on public.transfer_files for select to authenticated
  using (exists (select 1 from public.transfer_sessions t where t.id = transfer_id and t.owner_id = (select auth.uid())));

-- ---------- Totals ----------
create function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_staff('analytics.read');
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'users_new', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'users_blocked', (select count(*) from public.profiles where status = 'banned' or (status = 'suspended' and (status_until is null or status_until > now()))),
    'links_active', (select count(*) from public.transfer_sessions where method = 'link' and status = 'ready' and expires_at > now()),
    'links_uploading', (select count(*) from public.transfer_sessions where status = 'uploading' and expires_at > now()),
    'storage_used', private.storage_used(),
    'storage_cap', (private.setting_number('storage_cap_gb', 8) * 1073741824)::bigint,
    'deletions_late', (select count(*) from public.storage_deletions where attempts > 3),
    'support_open', (select count(*) from public.support_requests where status = 'open'),
    'emails_queued', (select count(*) from public.email_outbox where status in ('queued', 'sending')),
    'emails_failed', (select count(*) from public.email_outbox where status = 'failed' and created_at > now() - interval '7 days'));
end $$;

create function public.admin_usage(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare first_day date := (now() at time zone 'utc')::date - (least(greatest(p_days, 1), 90) - 1);
begin
  perform private.require_staff('analytics.read');
  return jsonb_build_object(
    'days', (select jsonb_agg(jsonb_build_object('day', d::date, 'metrics', coalesce((select jsonb_object_agg(x.metric, x.n) from
              (select u.metric, sum(u.count) n from public.usage_daily u where u.day = d::date group by u.metric) x), '{}')) order by d)
              from generate_series(first_day::timestamp, (now() at time zone 'utc')::date::timestamp, interval '1 day') d),
    'tools', coalesce((select jsonb_agg(jsonb_build_object('tool', t.tool, 'count', t.n) order by t.n desc) from
              (select u.tool, sum(u.count) n from public.usage_daily u where u.metric = 'conversions' and u.tool <> '' and u.day >= first_day group by u.tool order by 2 desc limit 15) t), '[]'));
end $$;

-- ---------- Users ----------
create function public.admin_list_users(p_search text default '', p_status public.account_status default null, p_limit int default 25, p_offset int default 0)
returns table (id uuid, email text, display_name text, status public.account_status, status_until timestamptz, created_at timestamptz, last_sign_in_at timestamptz, role public.staff_role)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare q text := lower(trim(coalesce(p_search, '')));
begin
  perform private.require_staff('users.read');
  return query
    select p.id, u.email::text, p.display_name, p.status, p.status_until, p.created_at, u.last_sign_in_at, m.role
    from public.profiles p join auth.users u on u.id = p.id left join public.admin_members m on m.user_id = p.id and m.disabled_at is null
    where (q = '' or position(q in lower(u.email)) > 0 or position(q in lower(coalesce(p.display_name, ''))) > 0 or p.id::text = q) and (p_status is null or p.status = p_status)
    order by p.created_at desc, p.id limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0);
end $$;

-- Names for lists that hold only account IDs.
create function public.admin_people(p_ids uuid[]) returns table (id uuid, email text, display_name text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_staff('users.read');
  return query select p.id, u.email::text, p.display_name from public.profiles p join auth.users u on u.id = p.id where p.id = any (p_ids[1:200]);
end $$;

-- Opening someone's record is logged. It holds counts, never file names or the tools they used.
create function public.admin_view_user(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform private.require_staff('users.read');
  select jsonb_build_object('id', p.id, 'email', u.email, 'display_name', p.display_name, 'status', p.status, 'status_reason', p.status_reason, 'status_until', p.status_until,
    'created_at', p.created_at, 'last_sign_in_at', u.last_sign_in_at, 'verified', u.email_confirmed_at is not null,
    'two_step', exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified'),
    'role', (select m.role from public.admin_members m where m.user_id = p.id and m.disabled_at is null),
    'conversions', (select count(*) from public.conversion_history c where c.user_id = p.id),
    'transfers', (select count(*) from public.transfer_sessions t where t.owner_id = p.id),
    'requests', (select count(*) from public.support_requests s where s.user_id = p.id))
  into r from public.profiles p join auth.users u on u.id = p.id where p.id = p_user;
  if r is null then raise exception 'Account not found' using errcode = 'P0002'; end if;
  perform private.audit('user.view', 'user', p_user::text, null, null, null);
  return r;
end $$;

create function public.admin_delete_user(p_user uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare why text; mail text;
begin
  perform private.require_staff('users.delete');
  why := private.require_reason(p_reason);
  if p_user = auth.uid() or exists (select 1 from public.admin_members where user_id = p_user) then
    raise exception 'Remove this person''s staff access first' using errcode = '42501';
  end if;
  delete from auth.users where id = p_user returning email into mail;  -- everything linked goes too, and stored files are queued for deletion
  if not found then raise exception 'Account not found' using errcode = 'P0002'; end if;
  perform private.audit('user.delete', 'user', p_user::text, null, null, why);
  if mail is not null then insert into public.email_outbox (to_email, template, priority) values (mail, 'account_deleted', 3); end if;
end $$;

-- Tell people when their account is suspended, banned or restored.
create function private.on_status_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.email_outbox (to_user, template, payload, priority)
  values (new.id, 'account_status', jsonb_build_object('status', new.status, 'until', new.status_until, 'reason', new.status_reason), 3);
  return null;
end $$;
create trigger status_changed after update of status on public.profiles for each row when (old.status is distinct from new.status) execute function private.on_status_changed();

-- ---------- Transfers ----------
create function public.admin_revoke_transfer(p_id text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare why text; t public.transfer_sessions;
begin
  perform private.require_staff('transfers.revoke');
  why := private.require_reason(p_reason);
  select * into t from public.transfer_sessions where id = p_id;
  if t.id is null or not public.end_transfer(p_id, 'revoked') then raise exception 'That link has already ended' using errcode = 'P0002'; end if;
  perform private.audit('transfer.revoke', 'transfer', p_id, jsonb_build_object('status', t.status, 'files', t.file_count, 'bytes', t.total_bytes, 'owner', t.owner_id), null, why);
  if t.owner_id is not null then
    insert into public.notifications (user_id, kind, title, body, link) values (t.owner_id, 'account', 'A link you shared was removed', 'MFV staff removed it. Contact support if you have questions.', '#/account/support');
  end if;
end $$;

-- ---------- Support ----------
create function public.admin_reply_support(p_request uuid, p_body text, p_internal boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.support_requests;
begin
  perform private.require_staff('support.manage');
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 5000 then raise exception 'The message must be 1 to 5,000 characters' using errcode = '22023'; end if;
  select * into r from public.support_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found' using errcode = 'P0002'; end if;
  insert into public.support_messages (request_id, author_id, internal, body) values (r.id, auth.uid(), p_internal, trim(p_body));
  perform private.audit(case when p_internal then 'support.note' else 'support.reply' end, 'support', r.id::text, null, null, null);
  if p_internal then return; end if;
  update public.support_requests set status = 'pending', assigned_to = coalesce(assigned_to, auth.uid()) where id = r.id;
  if r.user_id is not null then
    insert into public.notifications (user_id, kind, title, body, link) values (r.user_id, 'support', 'Support replied', left(r.subject, 140), '#/account/support/' || r.id);
    insert into public.email_outbox (to_user, template, payload, priority) values (r.user_id, 'support_reply', jsonb_build_object('id', r.id, 'subject', r.subject), 4);
  end if;
end $$;

create function public.admin_update_support(p_request uuid, p_status public.support_status, p_priority public.priority_level, p_assign uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare old public.support_requests;
begin
  perform private.require_staff('support.manage');
  if p_assign is not null and not exists (select 1 from public.admin_members m join public.role_permissions rp on rp.role = m.role
    where m.user_id = p_assign and m.disabled_at is null and rp.permission = 'support.manage') then
    raise exception 'That person cannot answer support' using errcode = '22023';
  end if;
  select * into old from public.support_requests where id = p_request for update;
  if old.id is null then raise exception 'Request not found' using errcode = 'P0002'; end if;
  update public.support_requests set status = p_status, priority = p_priority, assigned_to = p_assign where id = p_request;
  perform private.audit('support.update', 'support', p_request::text, jsonb_build_object('status', old.status, 'priority', old.priority, 'assigned_to', old.assigned_to),
    jsonb_build_object('status', p_status, 'priority', p_priority, 'assigned_to', p_assign), null);
end $$;

-- ---------- Messages to users ----------
create function private.check_message(p_title text, p_body text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if char_length(trim(coalesce(p_title, ''))) not between 3 and 140 then raise exception 'The title must be 3 to 140 characters' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 3 and 2000 then raise exception 'The message must be 3 to 2,000 characters' using errcode = '22023'; end if;
end $$;

create function public.admin_notify_user(p_user uuid, p_title text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_staff('notifications.send');
  perform private.check_message(p_title, p_body);
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Account not found' using errcode = 'P0002'; end if;
  insert into public.notifications (user_id, kind, title, body) values (p_user, 'account', trim(p_title), trim(p_body));
  perform private.audit('message.user', 'user', p_user::text, null, jsonb_build_object('title', trim(p_title)), null);
end $$;

-- In the app for everyone active. By email only for people who asked for announcements.
create function public.admin_announce(p_title text, p_body text, p_email boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare shown int; mailed int := 0;
begin
  perform private.require_staff('notifications.send');
  perform private.check_message(p_title, p_body);
  if not public.consume_rate_limit('announce', 5, 86400) then raise exception 'Up to 5 announcements a day. Please try again tomorrow' using errcode = '54000'; end if;
  insert into public.notifications (user_id, kind, title, body) select id, 'announcement', trim(p_title), trim(p_body) from public.profiles where status = 'active';
  get diagnostics shown = row_count;
  if p_email then
    insert into public.email_outbox (to_user, template, payload, priority)
    select p.id, 'announcement', jsonb_build_object('title', trim(p_title), 'body', trim(p_body)), 9
    from public.profiles p join public.user_settings s on s.user_id = p.id join auth.users u on u.id = p.id
    where p.status = 'active' and s.email_announcements and u.email_confirmed_at is not null;
    get diagnostics mailed = row_count;
  end if;
  perform private.audit('message.announce', 'everyone', null, null, jsonb_build_object('title', trim(p_title), 'shown', shown, 'emailed', mailed), null);
  return jsonb_build_object('shown', shown, 'emailed', mailed);
end $$;

-- Opting out also stops announcements that are already waiting to be sent.
create function private.on_opt_out() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.email_outbox where to_user = new.user_id and template = 'announcement' and status = 'queued';
  return null;
end $$;
create trigger opted_out after update of email_announcements on public.user_settings for each row when (old.email_announcements and not new.email_announcements) execute function private.on_opt_out();

create function public.unsubscribe(p_user uuid) returns void
language sql security definer set search_path = '' as $$ update public.user_settings set email_announcements = false where user_id = p_user; $$;

-- ---------- Sending queued email ----------
create function public.take_emails(p_limit int default 20) returns table (id bigint, to_user uuid, email text, template text, payload jsonb)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare room int;
begin
  perform pg_advisory_xact_lock(hashtext('mfv.email'));
  room := private.setting_number('email_daily_limit', 80) - (select count(*) from public.email_outbox o
    where (o.status = 'sent' and o.sent_at > now() - interval '24 hours') or (o.status = 'sending' and o.send_after > now()));
  if room <= 0 then return; end if;
  return query
    with picked as (  -- "sending" and past its time means the last attempt never reported back
      select o.id from public.email_outbox o where o.status in ('queued', 'sending') and o.send_after <= now()
      order by o.priority, o.send_after, o.id limit least(room, greatest(p_limit, 1), 50) for update skip locked),
    marked as (
      update public.email_outbox o set status = 'sending', attempts = o.attempts + 1, send_after = now() + interval '15 minutes' from picked where o.id = picked.id
      returning o.id, o.to_user, o.to_email, o.template, o.payload, o.priority)
    select k.id, k.to_user, coalesce(k.to_email, u.email::text), k.template, k.payload from marked k left join auth.users u on u.id = k.to_user order by k.priority, k.id;
end $$;

create function public.finish_email(p_id bigint, p_ok boolean, p_error text default null) returns void
language sql security definer set search_path = '' as $$
  update public.email_outbox set
    status = case when p_ok then 'sent' when attempts >= 5 then 'failed' else 'queued' end::public.email_status,
    sent_at = case when p_ok then now() end, payload = case when p_ok then '{}'::jsonb else payload end, last_error = left(p_error, 200),
    send_after = case when p_ok then send_after else now() + make_interval(mins => attempts * attempts * 10) end
  where id = p_id and status = 'sending';
$$;

create or replace function private.run_jobs() returns void
language plpgsql security definer set search_path = '' as $$
declare u text; k text;
begin
  perform private.expire_transfers();
  if not exists (select 1 from public.storage_deletions where next_try <= now())
    and not exists (select 1 from public.email_outbox where status in ('queued', 'sending') and send_after <= now()) then return; end if;
  select decrypted_secret into u from vault.decrypted_secrets where name = 'mfv_project_url';
  select decrypted_secret into k from vault.decrypted_secrets where name = 'mfv_jobs_key';
  if u is null or k is null then return; end if;
  perform net.http_post(url := u || '/functions/v1/jobs', body := '{}'::jsonb, headers := jsonb_build_object('content-type', 'application/json', 'x-mfv-jobs-key', k), timeout_milliseconds := 25000);
end $$;

-- ---------- Who may call what ----------
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname in ('admin_overview', 'admin_usage', 'admin_list_users', 'admin_people', 'admin_view_user', 'admin_delete_user', 'admin_revoke_transfer', 'admin_reply_support',
      'admin_update_support', 'admin_notify_user', 'admin_announce', 'unsubscribe', 'take_emails', 'finish_email'))
      or (n.nspname = 'private' and p.proname in ('guard_setting', 'on_status_changed', 'on_opt_out', 'check_message', 'run_jobs')) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    if f::text ~ '^(public\.)?admin_' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
grant execute on function public.unsubscribe(uuid), public.take_emails(int), public.finish_email(bigint, boolean, text) to service_role;
