begin;

-- Skycar sends the sign-up and password reset emails itself, so it also has to limit them: nobody may flood
-- someone's inbox or use up the day's emails. One row per email, kept for a day. The recipient and the visitor
-- are keyed hashes, never the email address or the network address.
create table public.account_email_uses (
  id uuid primary key default gen_random_uuid(),
  recipient text not null check (recipient ~ '^[0-9a-f]{64}$'),
  visitor text not null check (visitor ~ '^[0-9a-f]{64}$'),
  used_at timestamptz not null default clock_timestamp()
);
create index account_email_uses_recipient_idx on public.account_email_uses(recipient);
create index account_email_uses_visitor_idx on public.account_email_uses(visitor);
create index account_email_uses_used_at_idx on public.account_email_uses(used_at);

-- Counts one email and answers 'ok', or answers which limit is reached and counts nothing. Limits cover the last 24 hours.
-- The app passes the limits, so changing them needs no database change.
create function public.account_email_take(p_recipient text, p_visitor text, p_per_recipient integer, p_per_visitor integer, p_total integer)
returns text language plpgsql security invoker set search_path = '' as $$
begin
  if p_per_recipient is null or p_per_visitor is null or p_total is null then raise exception 'VALIDATION_FAILED'; end if;
  -- One at a time, so requests that arrive together can't slip past a limit.
  perform pg_advisory_xact_lock(hashtextextended('skycar:account-emails', 0));
  delete from public.account_email_uses where used_at <= clock_timestamp() - interval '1 day';
  if (select count(*) from public.account_email_uses) >= p_total then return 'total_reached'; end if;
  if (select count(*) from public.account_email_uses where recipient = p_recipient) >= p_per_recipient then return 'recipient_reached'; end if;
  if (select count(*) from public.account_email_uses where visitor = p_visitor) >= p_per_visitor then return 'visitor_reached'; end if;
  insert into public.account_email_uses(recipient, visitor) values (p_recipient, p_visitor);
  return 'ok';
end;
$$;

-- Only the server uses these.
alter table public.account_email_uses enable row level security;
revoke all on public.account_email_uses from public, anon, authenticated, service_role;
grant select, insert, delete on public.account_email_uses to service_role;
revoke all on function public.account_email_take(text, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.account_email_take(text, text, integer, integer, integer) to service_role;

commit;
