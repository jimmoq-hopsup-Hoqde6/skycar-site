begin;

-- #172: every AI photo check costs money, so all the app's servers share one count of them.
-- One row per check, kept for a day. The visitor is a keyed hash of their network address, never the address.
create table public.photo_check_uses (
  id uuid primary key default gen_random_uuid(),
  visitor text not null check (visitor ~ '^[0-9a-f]{64}$'),
  used_at timestamptz not null default clock_timestamp()
);
create index photo_check_uses_visitor_idx on public.photo_check_uses(visitor);
create index photo_check_uses_used_at_idx on public.photo_check_uses(used_at);

-- Counts one check and answers 'ok', or answers which limit is reached and counts nothing. Limits cover the last 24 hours.
-- The app passes the limits, so changing them needs no database change.
create function public.photo_check_take(p_visitor text, p_per_visitor integer, p_total integer) returns text
language plpgsql security invoker set search_path = '' as $$
begin
  if p_per_visitor is null or p_total is null then raise exception 'VALIDATION_FAILED'; end if;
  -- One at a time, so checks that arrive together can't slip past a limit.
  perform pg_advisory_xact_lock(hashtextextended('skycar:photo-checks', 0));
  delete from public.photo_check_uses where used_at <= clock_timestamp() - interval '1 day';
  if (select count(*) from public.photo_check_uses) >= p_total then return 'total_reached'; end if;
  if (select count(*) from public.photo_check_uses where visitor = p_visitor) >= p_per_visitor then return 'visitor_reached'; end if;
  insert into public.photo_check_uses(visitor) values (p_visitor);
  return 'ok';
end;
$$;

-- Only the server uses these.
alter table public.photo_check_uses enable row level security;
revoke all on public.photo_check_uses from public, anon, authenticated, service_role;
grant select, insert, delete on public.photo_check_uses to service_role;
revoke all on function public.photo_check_take(text, integer, integer) from public, anon, authenticated;
grant execute on function public.photo_check_take(text, integer, integer) to service_role;

commit;
