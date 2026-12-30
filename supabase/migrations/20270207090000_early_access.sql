begin;

-- "Rewards coming soon" (docs/REWARDS_TEASER.md): people who asked to hear when rewards start. Only adds.
-- wording is the sentence they saw when they agreed. visitor is a keyed hash, never the network address, and goes after a day.
create table public.early_access_sign_ups (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email) and length(email) between 3 and 320),
  wording text not null check (length(wording) between 1 and 300),
  visitor text check (visitor ~ '^[0-9a-f]{64}$'),
  joined_at timestamptz not null default clock_timestamp()
);
create index early_access_sign_ups_joined_idx on public.early_access_sign_ups(joined_at);
create index early_access_sign_ups_visitor_idx on public.early_access_sign_ups(visitor) where visitor is not null;

-- Answers 'ok', or which limit of the last 24 hours is reached. The limits are checked before the email is looked up, so the
-- answer never shows whether an email is already on the list. The app passes the limits.
create function public.early_access_join(p_email text, p_wording text, p_visitor text, p_per_visitor integer, p_total integer)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_email is null or p_wording is null or p_visitor is null or p_per_visitor is null or p_total is null then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  -- One at a time, so requests that arrive together can't slip past a limit.
  perform pg_advisory_xact_lock(hashtextextended('skycar:early-access', 0));
  update public.early_access_sign_ups set visitor = null where visitor is not null and joined_at <= clock_timestamp() - interval '1 day';
  if (select count(*) from public.early_access_sign_ups where joined_at > clock_timestamp() - interval '1 day') >= p_total then return 'total_reached'; end if;
  if (select count(*) from public.early_access_sign_ups where visitor = p_visitor) >= p_per_visitor then return 'visitor_reached'; end if;
  insert into public.early_access_sign_ups(email, wording, visitor) values (lower(p_email), p_wording, p_visitor)
    on conflict (email) do nothing;
  return 'ok';
end $$;

-- How many people are on the list, for the staff dashboard. Never who.
create function public.early_access_total() returns bigint
language sql stable security definer set search_path = '' as $$ select count(*) from public.early_access_sign_ups $$;

alter table public.early_access_sign_ups enable row level security;
revoke all on public.early_access_sign_ups from public, anon, authenticated, service_role;
revoke all on function public.early_access_join(text, text, text, integer, integer), public.early_access_total()
  from public, anon, authenticated, service_role;
grant execute on function public.early_access_join(text, text, text, integer, integer), public.early_access_total() to service_role;

commit;
