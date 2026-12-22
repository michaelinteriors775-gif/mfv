-- Launch security review: staff read accounts only through admin_ functions, so opening a record always leaves an audit entry.
-- Before this, staff could also read the profiles and activity tables directly, which was not logged.
drop policy "staff: users" on public.profiles;
drop policy "staff: activity" on public.user_activity;

create or replace function public.admin_view_user(p_user uuid) returns jsonb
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
    'requests', (select count(*) from public.support_requests s where s.user_id = p.id),
    'activity', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'created_at', a.created_at) order by a.id desc)
      from (select x.id, x.action, x.created_at from public.user_activity x where x.user_id = p.id order by x.id desc limit 20) a), '[]'))
  into r from public.profiles p join auth.users u on u.id = p.id where p.id = p_user;
  if r is null then raise exception 'Account not found' using errcode = 'P0002'; end if;
  perform private.audit('user.view', 'user', p_user::text, null, null, null);
  return r;
end $$;
