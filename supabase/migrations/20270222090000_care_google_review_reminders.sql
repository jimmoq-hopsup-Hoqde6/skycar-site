begin;

-- One email asking for a Google review of Skycar, a day after a job ends (docs/GOOGLE_REVIEWS.md, D-055).
--
-- Google doesn't allow asking only happy customers. So nothing here reads the stars, and a job that had a problem or ended in
-- a refund is asked about like any other, once the problem is settled.
-- Each person is asked once, however often they book. They are known by a hash of their email, never the address itself.
-- This script only adds: no existing table, function, trigger or check is changed.

create table public.care_google_review_asks (
  email_hash text primary key check (email_hash ~ '^[0-9a-f]{64}$'),
  journey_id uuid not null references public.care_journeys(id) on delete cascade,
  claimed_at timestamptz,
  attempts smallint not null default 0,
  retry_at timestamptz,
  -- 'sent', 'failed' or 'skipped': the end of it either way.
  outcome text check (outcome in ('sent', 'failed', 'skipped')),
  finished_at timestamptz,
  -- Went to Google from the app, so no email is needed.
  opened_at timestamptz,
  -- Asked us not to email about reviews.
  stopped_at timestamptz
);
create index care_google_review_asks_journey_idx on public.care_google_review_asks(journey_id);
alter table public.care_google_review_asks enable row level security;
revoke all on public.care_google_review_asks from public, anon, authenticated, service_role;

create function public.care_google_review_email(p_journey uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  return (select nullif(lower(btrim(coalesce(
      (select u.email::text from public.care_requests r join auth.users u on u.id = r.customer_id where r.id = j.account_request_id),
      (select g.payload->>'email' from public.care_guest_requests g where g.id = j.guest_request_id)))), '')
    from public.care_journeys j where j.id = p_journey);
end $$;

-- When the job was over, or null while it isn't. A customer who never answered counts after two more days.
create function public.care_google_review_job_ended(p_journey uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case
    when p.status = 'refunding' then null
    when p.status = 'refunded' then greatest(j.updated_at, p.refunded_at)
    when j.completion_review_state = 'confirmed' then greatest(j.updated_at, r.created_at)
    when j.completion_review_state = 'awaiting_review' then j.updated_at + interval '2 days'
  end
  from public.care_journeys j
  left join public.care_payments p on p.journey_id = j.id
  left join public.care_technician_reviews r on r.journey_id = j.id
  where j.id = p_journey and j.state = 'completed'
$$;

-- Jobs that ended more than a week ago are left alone, so switching this on never emails a backlog of old customers.
create function public.care_google_review_claim(p_limit integer) returns table(journey_id uuid, email text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'VALIDATION_FAILED'; end if;
  return query
  with ended as (
    select j.id, public.care_google_review_email(j.id) as email, public.care_google_review_job_ended(j.id) as at_time
    from public.care_journeys j
    where j.state = 'completed' and j.updated_at > clock_timestamp() - interval '180 days'
  ), people as (
    select distinct on (e.email) e.id, e.email, encode(sha256(convert_to(e.email, 'UTF8')), 'hex') as hash, e.at_time
    from ended e
    where e.email is not null and e.at_time <= clock_timestamp() - interval '1 day' and e.at_time > clock_timestamp() - interval '8 days'
    order by e.email, e.at_time desc, e.id
  ), due as (
    select p.id, p.email, p.hash from people p
    left join public.care_google_review_asks a on a.email_hash = p.hash
    where a.email_hash is null or (a.outcome is null and a.opened_at is null and a.stopped_at is null
      and coalesce(a.retry_at <= clock_timestamp(), true) and coalesce(a.claimed_at < clock_timestamp() - interval '10 minutes', true))
    order by p.at_time limit p_limit
  ), claimed as (
    insert into public.care_google_review_asks as a (email_hash, journey_id, claimed_at, attempts)
      select d.hash, d.id, clock_timestamp(), 1 from due d
    -- Checked again under the row's lock, so two runs at once never both send it.
    on conflict (email_hash) do update set journey_id = excluded.journey_id, claimed_at = excluded.claimed_at, attempts = a.attempts + 1
      where a.outcome is null and a.opened_at is null and a.stopped_at is null
        and coalesce(a.retry_at <= clock_timestamp(), true) and coalesce(a.claimed_at < clock_timestamp() - interval '10 minutes', true)
    returning a.email_hash, a.journey_id
  )
  select c.journey_id, d.email from claimed c join due d on d.hash = c.email_hash;
end $$;

-- 'retry' tries again after 10, 40, 90 and 160 minutes, then stops.
create function public.care_google_review_finish(p_journey uuid, p_outcome text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'failed', 'skipped') then raise exception 'VALIDATION_FAILED'; end if;
  update public.care_google_review_asks a set claimed_at = null,
    retry_at = case when p_outcome = 'retry' and a.attempts < 5 then clock_timestamp() + make_interval(mins => 10 * a.attempts * a.attempts) end,
    outcome = case when p_outcome <> 'retry' then p_outcome when a.attempts >= 5 then 'failed' end,
    finished_at = case when p_outcome <> 'retry' or a.attempts >= 5 then clock_timestamp() end
  where a.journey_id = p_journey and a.claimed_at is not null and a.outcome is null;
end $$;

-- 'opened': went to Google from the app. 'stopped': doesn't want these emails.
create function public.care_google_review_mark(p_journey uuid, p_mark text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  address text := public.care_google_review_email(p_journey);
  at_time timestamptz := clock_timestamp();
begin
  if p_mark is null or p_mark not in ('opened', 'stopped') then raise exception 'VALIDATION_FAILED'; end if;
  if address is null then return false; end if;
  insert into public.care_google_review_asks as a (email_hash, journey_id, opened_at, stopped_at)
    values (encode(sha256(convert_to(address, 'UTF8')), 'hex'), p_journey,
      case p_mark when 'opened' then at_time end, case p_mark when 'stopped' then at_time end)
    on conflict (email_hash) do update set opened_at = coalesce(a.opened_at, excluded.opened_at), stopped_at = coalesce(a.stopped_at, excluded.stopped_at);
  return true;
end $$;

revoke all on function public.care_google_review_email(uuid), public.care_google_review_job_ended(uuid), public.care_google_review_claim(integer),
  public.care_google_review_finish(uuid, text), public.care_google_review_mark(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.care_google_review_claim(integer), public.care_google_review_finish(uuid, text),
  public.care_google_review_mark(uuid, text) to service_role;

commit;
