begin;

-- Two surprises posted to a customer (docs/GOALS.md). Gift 1: once they have spent enough with Skycar. One dollar is one point, and an
-- extra car or a referred friend adds bonus points. Gift 2: once five friends they referred have finished a first job. Each comes once. Only adds. Needs 20270209090000 and the referrals in 20270118090000.
-- What it is stays out of this public repository. Works like the technicians' gifts in 20270211090000, on its own.
-- The row starts when the customer says where to post it, and from then on the reward is theirs. The address is deleted when staff
-- mark it as sent.
create table public.customer_rewards (
  user_id uuid not null references auth.users(id) on delete cascade,
  gift integer not null check (gift in (1, 2)),
  address jsonb check (jsonb_typeof(address) = 'object' and octet_length(address::text) <= 1000),
  asked_at timestamptz not null,
  sent_at timestamptz,
  sent_by uuid references auth.users(id) on delete set null,
  primary key (user_id, gift),
  check ((address is not null) = (sent_at is null))
);
create index customer_rewards_sent_by_idx on public.customer_rewards(sent_by);

create function public.customer_reward_target_cents() returns bigint language sql immutable set search_path = '' as $$ select 200000::bigint $$;
-- From here on the customer is told that they are close.
create function public.customer_reward_close_cents() returns bigint language sql immutable set search_path = '' as $$ select 150000::bigint $$;

-- So many friends, counted as in customer_bonus, unlock gift 2.
create function public.customer_reward_friends() returns integer language sql immutable set search_path = '' as $$ select 5 $$;

-- What this person paid by card for finished and confirmed jobs, with extra work and GST, less anything given back. Credit and
-- vouchers used on a booking are not money spent on it. The same bookings as the goal list: their own, and those added to their Garage.
create function public.customer_spent_cents(p_user uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(p.amount_cents - coalesce(p.partial_refunded_cents, 0)
      + (select coalesce(sum(x.total_price_cents - coalesce(x.partial_refunded_cents, 0)), 0) from public.care_extra_work x
          where x.journey_id = j.id and x.status = 'approved' and x.payment_status = 'held')), 0)::bigint
  from (select r.id from public.care_requests r where r.customer_id = p_user
      union select o.request_id from public.care_guest_owners o where o.user_id = p_user and o.mine) mine
  join public.care_journeys j on j.id = mine.id
  join public.care_payments p on p.journey_id = j.id and p.status = 'held'
  where j.completion_review_state = 'confirmed' and public.goals_job_counts(j.id)
$$;

-- Bonus points, never by chance. An extra car is every number plate after the first car, two at most: a plate counts once, so removing a
-- car and adding it again gives nothing. A friend counts once the referral is settled: new to Skycar, first job finished, and not once
-- that job is refunded. Whether it also earned a discount doesn't matter. 20270212090000 settles a first job of any price.
create function public.customer_bonus(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('car_points', 50, 'cars_max', 2, 'friend_points', 250,
    'cars', (select greatest(0, least(2, count(distinct plate) + least(count(*) filter (where plate is null), 1) - 1, count(distinct plate)))
      from (select nullif(regexp_replace(upper(registration), '[^A-Z0-9]', '', 'g'), '') as plate from public.vehicles where owner_id = p_user) cars),
    'friends', (select count(*) from public.care_referrals f
      join public.care_payments p on p.journey_id = f.journey_id and p.status = 'held'
      where f.referrer_user_id = p_user and f.settled_at is not null and not public.care_referral_is_technician(f.journey_id, p_user)))
$$;

-- How far the bar is, with each bonus point worth one dollar.
create function public.customer_reward_total(p_user uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select public.customer_spent_cents(p_user) + 100 * ((b ->> 'cars')::bigint * (b ->> 'car_points')::bigint + (b ->> 'friends')::bigint * (b ->> 'friend_points')::bigint)
  from public.customer_bonus(p_user) b
$$;

-- The bar belongs to the Garage: it opens once there is a car in it, and everything spent before that counts. Once the customer has said
-- where to post the reward it stays open, also without a car. With an address: where to post it, which can be changed until it is sent.
create function public.customer_reward(p_actor uuid, p_address jsonb default null, p_gift integer default 1) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare total bigint; friends integer; bonus jsonb; reward public.customer_rewards; thanks public.customer_rewards; car boolean;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'customer') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  total := public.customer_reward_total(p_actor);
  bonus := public.customer_bonus(p_actor);
  friends := (bonus ->> 'friends')::integer;
  car := exists (select 1 from public.vehicles where owner_id = p_actor and archived_at is null);
  if p_address is not null then
    if p_gift is null or p_gift not in (1, 2) then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
    if (not car or case p_gift when 1 then total < public.customer_reward_target_cents() else friends < public.customer_reward_friends() end)
      and not exists (select 1 from public.customer_rewards where user_id = p_actor and gift = p_gift) then
      raise exception using errcode = 'P0001', message = 'NOT_EARNED';
    end if;
    insert into public.customer_rewards as t (user_id, gift, address, asked_at) values (p_actor, p_gift, p_address, clock_timestamp())
      on conflict (user_id, gift) do update set address = excluded.address, asked_at = clock_timestamp()
        where t.sent_at is null and t.address is distinct from excluded.address;
    if exists (select 1 from public.customer_rewards where user_id = p_actor and gift = p_gift and sent_at is not null) then
      raise exception using errcode = 'P0001', message = 'ALREADY_SENT';
    end if;
  end if;
  select * into reward from public.customer_rewards where user_id = p_actor and gift = 1;
  select * into thanks from public.customer_rewards where user_id = p_actor and gift = 2;
  return jsonb_build_object('total_cents', total, 'from_cents', 0, 'target_cents', public.customer_reward_target_cents(),
    'close_cents', public.customer_reward_close_cents(), 'earned', total >= public.customer_reward_target_cents() or reward.user_id is not null,
    'address', reward.address, 'sent_at', reward.sent_at, 'previous_sent_at', null, 'needs_garage', not car and reward.user_id is null and thanks.user_id is null,
    'bonus', bonus, 'friends_gift', jsonb_build_object('needed', public.customer_reward_friends(), 'friends', friends,
      'earned', friends >= public.customer_reward_friends() or thanks.user_id is not null, 'address', thanks.address, 'sent_at', thanks.sent_at));
end $$;

-- Staff see the rewards to post and those sent. Someone who hasn't given an address yet isn't listed: there is nothing to do.
create function public.customer_reward_list(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('person_id', t.user_id, 'gift', t.gift, 'name', coalesce(t.address ->> 'name', 'Customer'),
      'total_cents', public.customer_reward_total(t.user_id), 'address', t.address, 'asked_at', t.asked_at, 'sent_at', t.sent_at)
      order by t.sent_at nulls first, t.asked_at), '[]') from public.customer_rewards t);
end $$;

-- p_asked_at is the address staff were looking at. If it has changed since, nothing is marked. Repeating it is fine.
create function public.customer_reward_sent(p_actor uuid, p_person uuid, p_asked_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare reward public.customer_rewards;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select * into reward from public.customer_rewards where user_id = p_person and asked_at = p_asked_at for update;
  if not found then
    raise exception using errcode = 'P0001', message = case when exists (select 1 from public.customer_rewards where user_id = p_person and address is not null)
      then 'ADDRESS_CHANGED' else 'NOT_FOUND' end;
  end if;
  if reward.sent_at is not null then return; end if;
  update public.customer_rewards set sent_at = clock_timestamp(), sent_by = p_actor, address = null where user_id = p_person and gift = reward.gift;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id) values (p_actor, 'customer_reward.sent', 'customer_reward', p_person::text);
end $$;

alter table public.customer_rewards enable row level security;
revoke all on public.customer_rewards from public, anon, authenticated, service_role;
revoke all on function public.customer_reward_target_cents(), public.customer_reward_close_cents(), public.customer_reward_friends(), public.customer_spent_cents(uuid),
  public.customer_bonus(uuid), public.customer_reward_total(uuid) from public, anon, authenticated;
revoke all on function public.customer_reward(uuid, jsonb, integer), public.customer_reward_list(uuid), public.customer_reward_sent(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.customer_reward(uuid, jsonb, integer), public.customer_reward_list(uuid), public.customer_reward_sent(uuid, uuid, timestamptz) to service_role;

commit;
