begin;

-- Surprise gifts ("packs") posted to a technician when their turnover reaches each amount below (docs/GOALS.md). Only adds.
-- They come one after another: the next one starts once the one before it has been posted.
-- What it is stays out of this public repository.
-- The row starts when we tell the technician or they say where to post it, and from then on the reward is theirs.
-- The address is deleted when staff mark the pack as sent.
create table public.technician_packs (
  expert_id uuid not null references public.care_experts(id),
  gift integer not null check (gift >= 1),
  address jsonb check (jsonb_typeof(address) = 'object' and octet_length(address::text) <= 1000),
  asked_at timestamptz,
  sent_at timestamptz,
  sent_by uuid references auth.users(id) on delete set null,
  -- The email that says a reward is unlocked: when it was last tried, how often, and when it went out.
  tell_at timestamptz,
  tell_tries integer not null default 0,
  told_at timestamptz,
  primary key (expert_id, gift),
  check ((address is not null) = (asked_at is not null and sent_at is null)),
  check (sent_at is null or asked_at is not null)
);
create index technician_packs_sent_by_idx on public.technician_packs(sent_by);

-- The technician's own turnover: their price for each job and its extra work, before Skycar's fee and GST. A part refund takes
-- off the same share. The 10% warranty reserve stays in, it is still their money. Quotes from before D-011 have no breakdown,
-- so their fee and GST are worked back out. Only jobs that were paid for, finished and confirmed, by the same rule as the goals.
create function public.technician_turnover_cents(p_expert uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(round(sum(coalesce(q.technician_price_cents, q.total_price_cents / 1.265) * (1 - coalesce(p.partial_refunded_cents, 0)::numeric / q.total_price_cents)
      + (select coalesce(sum(x.technician_price_cents * (1 - coalesce(x.partial_refunded_cents, 0)::numeric / x.total_price_cents)), 0) from public.care_extra_work x
          where x.journey_id = j.id and x.status = 'approved' and x.payment_status = 'held'))), 0)::bigint
  from public.care_journeys j
  join public.care_reviewed_quotes q on q.id = j.selected_quote_id
  join public.care_payments p on p.journey_id = j.id and p.status = 'held'
  where j.expert_id = p_expert and j.completion_review_state = 'confirmed' and public.goals_job_counts(j.id)
$$;

-- Total turnover for each gift. Another gift is one more number here.
create function public.technician_pack_targets() returns bigint[] language sql immutable set search_path = '' as $$ select array[500000, 1500000]::bigint[] $$;

-- From this gift on, only for technicians who pay for their membership after the trial. Null: none of the gifts is for members only.
create function public.technician_pack_members_from() returns integer language sql immutable set search_path = '' as $$ select null::integer $$;

-- Past the trial and agreed to pay (20270210090000_*, D-044). Only asked once a gift is for members only.
create function public.technician_pack_member(p_expert uuid) returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((public.care_job_membership_view(p_expert) ->> 'required')::boolean and public.care_job_membership_view(p_expert) ->> 'state' = 'member', false);
end $$;

-- The gift a technician is on, where its bar starts and ends, and its row if there is one. After the last
-- gift open to them it stays there. A members' gift that was already unlocked stays theirs if they stop paying.
create function public.technician_pack_now(p_expert uuid, out gift integer, out from_cents bigint, out target_cents bigint, out pack public.technician_packs)
language plpgsql stable security definer set search_path = '' as $$
declare targets bigint[] := public.technician_pack_targets(); last_gift integer := array_length(targets, 1);
begin
  -- Two steps, so the membership is never looked up without need: an "and" may check both sides.
  if last_gift >= public.technician_pack_members_from() then
    if not public.technician_pack_member(p_expert) then
      last_gift := greatest(public.technician_pack_members_from() - 1, (select max(t.gift) from public.technician_packs t where t.expert_id = p_expert));
    end if;
  end if;
  gift := least((select count(*) from public.technician_packs t where t.expert_id = p_expert and t.sent_at is not null) + 1, last_gift);
  from_cents := coalesce(targets[gift - 1], 0);
  target_cents := targets[gift];
  select * into pack from public.technician_packs t where t.expert_id = p_expert and t.gift = technician_pack_now.gift;
end $$;

-- The signed-in technician's own gift. With an address: where to post it, which can be changed until it is sent.
create function public.technician_pack(p_actor uuid, p_address jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare expert uuid; turnover bigint; now_on record;
begin
  select a.expert_id into expert from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
    where a.user_id = p_actor and a.active and e.active
      and exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician');
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  turnover := public.technician_turnover_cents(expert);
  select * into now_on from public.technician_pack_now(expert);
  if p_address is not null then
    if (now_on.pack).sent_at is not null then raise exception using errcode = 'P0001', message = 'ALREADY_SENT'; end if;
    if turnover < now_on.target_cents and (now_on.pack).expert_id is null then raise exception using errcode = 'P0001', message = 'NOT_EARNED'; end if;
    insert into public.technician_packs as t (expert_id, gift, address, asked_at) values (expert, now_on.gift, p_address, clock_timestamp())
      on conflict (expert_id, gift) do update set address = excluded.address, asked_at = clock_timestamp()
        where t.sent_at is null and t.address is distinct from excluded.address;
    -- Staff marked it as sent in the same moment.
    if exists (select 1 from public.technician_packs t where t.expert_id = expert and t.gift = now_on.gift and t.sent_at is not null) then
      raise exception using errcode = 'P0001', message = 'ALREADY_SENT';
    end if;
    select * into now_on from public.technician_pack_now(expert);
  end if;
  return jsonb_build_object('turnover_cents', turnover, 'from_cents', now_on.from_cents, 'target_cents', now_on.target_cents,
    'earned', turnover >= now_on.target_cents or (now_on.pack).expert_id is not null, 'address', (now_on.pack).address, 'sent_at', (now_on.pack).sent_at,
    'previous_sent_at', (select t.sent_at from public.technician_packs t where t.expert_id = expert and t.gift = now_on.gift - 1));
end $$;

-- Staff see every gift that is due or sent. Those still to post come first.
create function public.technician_pack_list(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return (
    with technician as (select e.id, e.business_name, e.active, public.technician_turnover_cents(e.id) as turnover from public.care_experts e),
    due as (
      select t.expert_id, t.gift, t.address, t.asked_at, t.sent_at from public.technician_packs t
      union all
      select e.id, n.gift, null, null, null from technician e cross join lateral public.technician_pack_now(e.id) n
        where e.active and (n.pack).expert_id is null and e.turnover >= n.target_cents
    )
    select coalesce(jsonb_agg(jsonb_build_object('expert_id', e.id, 'gift', d.gift, 'business_name', e.business_name, 'turnover_cents', e.turnover,
      'address', d.address, 'asked_at', d.asked_at, 'sent_at', d.sent_at) order by d.sent_at nulls first, d.asked_at nulls last, e.business_name), '[]')
    from due d join technician e on e.id = d.expert_id);
end $$;

-- p_asked_at is the address staff were looking at. If it has changed since, nothing is marked. Repeating it is fine.
create function public.technician_pack_sent(p_actor uuid, p_expert uuid, p_asked_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare pack public.technician_packs;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select * into pack from public.technician_packs t where t.expert_id = p_expert and t.asked_at = p_asked_at for update;
  if not found then
    raise exception using errcode = 'P0001', message = case when exists (select 1 from public.technician_packs t where t.expert_id = p_expert and t.address is not null)
      then 'ADDRESS_CHANGED' else 'NOT_FOUND' end;
  end if;
  if pack.sent_at is not null then return; end if;
  update public.technician_packs t set sent_at = clock_timestamp(), sent_by = p_actor, address = null where t.expert_id = p_expert and t.gift = pack.gift;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id) values (p_actor, 'technician_pack.sent', 'technician_pack', p_expert::text);
end $$;

-- Technicians to email that a gift is unlocked. A row is handed out again after 10 minutes, five times at most, until
-- technician_pack_told. Someone who has already said where to post it knows about it.
create function public.technician_packs_to_tell(p_limit integer) returns table (expert_id uuid, gift integer, email text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'VALIDATION_FAILED'; end if;
  insert into public.technician_packs(expert_id, gift)
    select e.id, n.gift from public.care_experts e cross join lateral public.technician_pack_now(e.id) n
    where e.active and exists (select 1 from public.care_technician_accounts a where a.expert_id = e.id and a.active)
      and (n.pack).expert_id is null and public.technician_turnover_cents(e.id) >= n.target_cents
    on conflict do nothing;
  return query
  with due as (
    select t.expert_id, t.gift from public.technician_packs t
    where t.told_at is null and t.asked_at is null and t.tell_tries < 5 and coalesce(t.tell_at, '-infinity') < clock_timestamp() - interval '10 minutes'
    order by t.tell_at nulls first limit p_limit for update skip locked
  ), claimed as (
    update public.technician_packs t set tell_at = clock_timestamp(), tell_tries = t.tell_tries + 1 from due
      where t.expert_id = due.expert_id and t.gift = due.gift returning t.expert_id, t.gift
  )
  select c.expert_id, c.gift, u.email::text from claimed c
  join public.care_technician_accounts a on a.expert_id = c.expert_id and a.active
  join auth.users u on u.id = a.user_id where u.email is not null;
end $$;

create function public.technician_pack_told(p_expert uuid, p_gift integer) returns void language sql security definer set search_path = '' as $$
  update public.technician_packs set told_at = clock_timestamp() where expert_id = p_expert and gift = p_gift and told_at is null;
$$;

alter table public.technician_packs enable row level security;
revoke all on public.technician_packs from public, anon, authenticated, service_role;
revoke all on function public.technician_turnover_cents(uuid), public.technician_pack_targets(), public.technician_pack_members_from(), public.technician_pack_member(uuid), public.technician_pack_now(uuid), public.technician_pack(uuid, jsonb),
  public.technician_pack_list(uuid), public.technician_pack_sent(uuid, uuid, timestamptz),
  public.technician_packs_to_tell(integer), public.technician_pack_told(uuid, integer) from public, anon, authenticated;
grant execute on function public.technician_pack(uuid, jsonb), public.technician_pack_list(uuid), public.technician_pack_sent(uuid, uuid, timestamptz),
  public.technician_packs_to_tell(integer), public.technician_pack_told(uuid, integer) to service_role;

commit;
