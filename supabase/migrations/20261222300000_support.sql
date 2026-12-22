-- MFV support: users open requests and reply through these functions, which check ownership, size and rate.

create function public.create_support_request(p_subject text, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if char_length(trim(coalesce(p_subject, ''))) not between 3 and 200 then raise exception 'The subject must be 3 to 200 characters' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 10 and 5000 then raise exception 'The message must be 10 to 5,000 characters' using errcode = '22023'; end if;
  if not public.consume_rate_limit('support-new:' || auth.uid(), 5, 86400) then
    raise exception 'You can open 5 requests a day. Add to an existing one, or try again tomorrow' using errcode = '54000';
  end if;
  insert into public.support_requests (user_id, subject) values (auth.uid(), trim(p_subject)) returning id into rid;
  insert into public.support_messages (request_id, author_id, body) values (rid, auth.uid(), trim(p_body));
  return rid;
end $$;

create function public.reply_support_request(p_request uuid, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.support_requests;
begin
  if auth.uid() is null or not private.is_active() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into r from public.support_requests where id = p_request and user_id = auth.uid() for update;
  if r.id is null then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if r.status = 'closed' then raise exception 'This request is closed. Please open a new one' using errcode = '22023'; end if;
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 5000 then raise exception 'The message must be 1 to 5,000 characters' using errcode = '22023'; end if;
  if not public.consume_rate_limit('support-reply:' || auth.uid(), 30, 86400) then
    raise exception 'Too many messages today. Please try again tomorrow' using errcode = '54000';
  end if;
  insert into public.support_messages (request_id, author_id, body) values (r.id, auth.uid(), trim(p_body));
  update public.support_requests set status = 'open' where id = r.id;  -- a new message reopens a resolved request
end $$;

revoke all on function public.create_support_request(text, text), public.reply_support_request(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.create_support_request(text, text), public.reply_support_request(uuid, text) to authenticated;
