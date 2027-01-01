begin;

-- A surprise reward (the "pack"), posted once to each technician after their first $5,000 (docs/GOALS.md). Only adds.
-- What it is stays out of this public repository.
-- The row starts when we tell the technician or they say where to post it, and from then on the reward is theirs.
-- The address is deleted when staff mark the pack as sent.
create table public.technician_packs (
  expert_id uuid primary key references public.care_experts(id),
  address jsonb check (jsonb_typeof(address) = 'object' and octet_length(address::text) <= 1000),
  asked_at timestamptz,
  sent_at timestamptz,
  sent_by uuid references auth.users(id) on delete set null,
  -- The email that says a reward is unlocked: when it was last tried, how often, and when it went out.
  tell_at timestamptz,
  tell_tries integer not null default 0,
  told_at timestamptz,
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

create function public.technician_pack_target_cents() returns bigint language sql immutable set search_path = '' as $$ select 500000::bigint $$;

-- The signed-in technician's own pack. With an address: where to post it, which can be changed until it is sent.
create function public.technician_pack(p_actor uuid, p_address jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare expert uuid; turnover bigint; pack public.technician_packs;
begin
  select a.expert_id into expert from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
    where a.user_id = p_actor and a.active and e.active
      and exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician');
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  turnover := public.technician_turnover_cents(expert);
  if p_address is not null then
    if turnover < public.technician_pack_target_cents() and not exists (select 1 from public.technician_packs where expert_id = expert) then
      raise exception using errcode = 'P0001', message = 'NOT_EARNED';
    end if;
    insert into public.technician_packs as t (expert_id, address, asked_at) values (expert, p_address, clock_timestamp())
      on conflict (expert_id) do update set address = excluded.address, asked_at = clock_timestamp()
        where t.sent_at is null and t.address is distinct from excluded.address;
    if exists (select 1 from public.technician_packs where expert_id = expert and sent_at is not null) then
      raise exception using errcode = 'P0001', message = 'ALREADY_SENT';
    end if;
  end if;
  select * into pack from public.technician_packs where expert_id = expert;
  return jsonb_build_object('turnover_cents', turnover, 'target_cents', public.technician_pack_target_cents(),
    'earned', turnover >= public.technician_pack_target_cents() or pack.expert_id is not null, 'address', pack.address, 'sent_at', pack.sent_at);
end $$;

-- Staff see everyone who has reached it. Packs still to post come first.
create function public.technician_pack_list(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('expert_id', e.id, 'business_name', e.business_name, 'turnover_cents', e.turnover,
      'address', t.address, 'asked_at', t.asked_at, 'sent_at', t.sent_at) order by t.sent_at nulls first, t.asked_at nulls last, e.business_name), '[]')
    from (select id, business_name, active, public.technician_turnover_cents(id) as turnover from public.care_experts) e
    left join public.technician_packs t on t.expert_id = e.id
    where t.expert_id is not null or (e.active and e.turnover >= public.technician_pack_target_cents()));
end $$;

-- p_asked_at is the address staff were looking at. If it has changed since, nothing is marked. Repeating it is fine.
create function public.technician_pack_sent(p_actor uuid, p_expert uuid, p_asked_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare pack public.technician_packs;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select * into pack from public.technician_packs where expert_id = p_expert for update;
  if pack.asked_at is null then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if pack.asked_at is distinct from p_asked_at then raise exception using errcode = 'P0001', message = 'ADDRESS_CHANGED'; end if;
  if pack.sent_at is not null then return; end if;
  update public.technician_packs set sent_at = clock_timestamp(), sent_by = p_actor, address = null where expert_id = p_expert;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id) values (p_actor, 'technician_pack.sent', 'technician_pack', p_expert::text);
end $$;

-- Technicians to email that a reward is unlocked. A row is handed out again after 10 minutes, five times at most, until
-- technician_pack_told. Someone who has already said where to post it knows about it.
create function public.technician_packs_to_tell(p_limit integer) returns table (expert_id uuid, email text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'VALIDATION_FAILED'; end if;
  insert into public.technician_packs(expert_id)
    select e.id from public.care_experts e
    where e.active and exists (select 1 from public.care_technician_accounts a where a.expert_id = e.id and a.active)
      and not exists (select 1 from public.technician_packs t where t.expert_id = e.id)
      and public.technician_turnover_cents(e.id) >= public.technician_pack_target_cents()
    on conflict do nothing;
  return query
  with due as (
    select t.expert_id from public.technician_packs t
    where t.told_at is null and t.asked_at is null and t.tell_tries < 5 and coalesce(t.tell_at, '-infinity') < clock_timestamp() - interval '10 minutes'
    order by t.tell_at nulls first limit p_limit for update skip locked
  ), claimed as (
    update public.technician_packs t set tell_at = clock_timestamp(), tell_tries = t.tell_tries + 1 from due where t.expert_id = due.expert_id returning t.expert_id
  )
  select c.expert_id, u.email::text from claimed c
  join public.care_technician_accounts a on a.expert_id = c.expert_id and a.active
  join auth.users u on u.id = a.user_id where u.email is not null;
end $$;

create function public.technician_pack_told(p_expert uuid) returns void language sql security definer set search_path = '' as $$
  update public.technician_packs set told_at = clock_timestamp() where expert_id = p_expert and told_at is null;
$$;

alter table public.technician_packs enable row level security;
revoke all on public.technician_packs from public, anon, authenticated, service_role;
revoke all on function public.technician_turnover_cents(uuid), public.technician_pack_target_cents(), public.technician_pack(uuid, jsonb),
  public.technician_pack_list(uuid), public.technician_pack_sent(uuid, uuid, timestamptz),
  public.technician_packs_to_tell(integer), public.technician_pack_told(uuid) from public, anon, authenticated;
grant execute on function public.technician_pack(uuid, jsonb), public.technician_pack_list(uuid), public.technician_pack_sent(uuid, uuid, timestamptz),
  public.technician_packs_to_tell(integer), public.technician_pack_told(uuid) to service_role;

commit;
