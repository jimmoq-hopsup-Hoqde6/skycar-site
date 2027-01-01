begin;

-- A referral gives points on the customers' reward bar and no money off for anyone (docs/REFERRALS.md). The points are counted in
-- 20270211100000, from the referrals settled here. A friend's code now works on a job of any price.
-- Credit already given stays: a $20 discount on a booking, the $25 it leads to, and every reward already earned.
-- Replaces care_referral_enter, care_referral_settle and care_referral_overview (20270118090000). care_referral_rules now only serves
-- bookings that already had the $20.

-- Referrals from now on carry no discount for the friend.
alter table public.care_referrals alter column friend_credit_id drop not null;

-- Whether a paid booking is a friend's first. The $20 was checked when its checkout opened. Otherwise it is decided now, because a friend can
-- enter the code on several bookings before paying: only the first one that was paid for counts, and never the referrer's own.
create function public.care_referral_counts(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.care_referrals f
    join public.care_payments p on p.journey_id = f.journey_id and p.status = 'held'
    where f.journey_id = p_journey and (
      exists (select 1 from public.care_booking_credits b where b.journey_id = f.journey_id and b.credit_id = f.friend_credit_id and b.status = 'used')
      or not public.care_referral_is_own(p_journey, f.referrer_user_id) and not exists (
        select 1 from public.care_payments o
        where o.journey_id <> p_journey and o.status in ('held', 'refunding') and (o.held_at, o.journey_id) < (p.held_at, p.journey_id)
          and public.care_referral_same_person(p_journey, o.journey_id)))
  )
$$;
revoke all on function public.care_referral_counts(uuid) from public, anon, authenticated, service_role;

-- A friend enters a code on their booking, at any price. A second code replaces the first until they pay.
create or replace function public.care_referral_enter(p_journey uuid, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  referrer uuid;
begin
  perform public.care_credit_lock_booking(p_journey);
  select c.user_id into referrer from public.care_referral_codes c
    where c.code = regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g');
  if referrer is null then raise exception 'REFERRAL_CODE_UNKNOWN' using errcode = 'P0001'; end if;
  if public.care_referral_is_own(p_journey, referrer) or public.care_referral_is_technician(p_journey, referrer) then
    raise exception 'REFERRAL_OWN_CODE' using errcode = 'P0001';
  end if;
  if not public.care_referral_is_new(p_journey) then raise exception 'REFERRAL_NOT_NEW' using errcode = 'P0001'; end if;
  insert into public.care_referrals(journey_id, referrer_user_id) values (p_journey, referrer)
    on conflict (journey_id) do update set referrer_user_id = excluded.referrer_user_id;
end;
$$;

-- The friend confirmed the finished work, so the referral counts. Only a friend who had the $20 still earns the other person their $25.
create or replace function public.care_referral_settle() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  referral public.care_referrals;
  rules record;
  credit uuid;
begin
  select f.* into referral from public.care_referrals f where f.journey_id = new.id and f.settled_at is null;
  if not found or not public.care_referral_counts(new.id) then return null; end if;
  if exists (select 1 from public.care_booking_credits b where b.journey_id = new.id and b.credit_id = referral.friend_credit_id and b.status = 'used')
    and not public.care_referral_is_technician(new.id, referral.referrer_user_id) then
    select * into rules from public.care_referral_rules();
    -- One at a time for each referrer, so two friends confirming together can't pass the limit.
    perform 1 from public.care_referral_codes c where c.user_id = referral.referrer_user_id for update;
    if (select count(*) from public.care_credits c where c.kind = 'referral_reward' and c.owner_user_id = referral.referrer_user_id
      and c.voided_at is null and c.created_at > clock_timestamp() - interval '1 year') < rules.rewards_per_year then
      insert into public.care_credits(kind, owner_user_id, amount_cents, min_total_cents, expires_at)
        values ('referral_reward', referral.referrer_user_id, rules.reward_cents, rules.reward_min_total_cents,
          clock_timestamp() + make_interval(months => rules.reward_months))
        returning id into credit;
    end if;
  end if;
  update public.care_referrals set settled_at = clock_timestamp(), reward_credit_id = credit where journey_id = new.id;
  return null;
end;
$$;

-- As before, but friends without a discount are waiting too, and with how many friends count. The amounts stay in the answer only so the
-- website from before this change keeps working until it is replaced.
create or replace function public.care_referral_overview(p_user uuid, p_create boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea;
  made text;
  rules record;
begin
  if not exists (select 1 from public.user_roles r where r.user_id = p_user and r.role = 'customer') then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  while p_create and not exists (select 1 from public.care_referral_codes c where c.user_id = p_user) loop
    -- Two random UUIDs' worth of hash: far more than eight characters need.
    bytes := sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8'));
    select string_agg(substr(alphabet, get_byte(bytes, n) % length(alphabet) + 1, 1), '') into made from generate_series(0, 7) n;
    insert into public.care_referral_codes(user_id, code) values (p_user, made) on conflict do nothing;
  end loop;
  select * into rules from public.care_referral_rules();
  return jsonb_build_object(
    'code', (select c.code from public.care_referral_codes c where c.user_id = p_user),
    'friend_cents', rules.friend_cents, 'min_total_cents', rules.friend_min_total_cents,
    'reward_cents', rules.reward_cents, 'reward_min_total_cents', rules.reward_min_total_cents,
    'reward_months', rules.reward_months, 'rewards_per_year', rules.rewards_per_year,
    -- Friends who have paid after entering the code and whose job isn't confirmed yet.
    'friends_waiting', (select count(*) from public.care_referrals f join public.care_journeys j on j.id = f.journey_id
      where f.referrer_user_id = p_user and f.settled_at is null and j.completion_review_state is distinct from 'confirmed'
        and public.care_referral_counts(f.journey_id)),
    -- Each gives points, as in customer_bonus (20270211100000).
    'friends_counted', (select count(*) from public.care_referrals f join public.care_payments p on p.journey_id = f.journey_id and p.status = 'held'
      where f.referrer_user_id = p_user and f.settled_at is not null and not public.care_referral_is_technician(f.journey_id, p_user)),
    'rewards', coalesce((select jsonb_agg(jsonb_build_object('amount_cents', c.amount_cents, 'expires_at', c.expires_at,
        'state', case
          when exists (select 1 from public.care_booking_credits b where b.credit_id = c.id and b.status = 'used') then 'used'
          when c.voided_at is not null then 'cancelled'
          when c.expires_at <= clock_timestamp() then 'expired' else 'ready' end) order by c.created_at desc, c.id)
      from public.care_credits c where c.kind = 'referral_reward' and c.owner_user_id = p_user), '[]'::jsonb));
end;
$$;

commit;
