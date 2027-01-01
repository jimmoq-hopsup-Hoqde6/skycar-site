begin;

-- The customer has until the end of the next day to sign off or report a problem (Marcel, 2 January 2027, D-063), so paint can be
-- looked at in daylight. Replaces care_answer_due() from 20270113090000. The reminder follows: about 6 pm on that last day.
-- Jobs already waiting keep the deadline they were given.
create or replace function public.care_answer_due(p_at timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select ((p_at at time zone 'Australia/Adelaide')::date + 2)::timestamp at time zone 'Australia/Adelaide'
$$;
revoke all on function public.care_answer_due(timestamptz) from public, anon, authenticated, service_role;

commit;
