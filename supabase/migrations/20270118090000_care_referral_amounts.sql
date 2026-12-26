begin;

-- $25 for every referral (docs/REFERRALS.md). The customer who refers a friend now gets $25 off, on a job of $250 or
-- more. The friend still gets $20 off a first job of $200 or more. Discounts and rewards already given keep their amounts.
-- Replaces care_referral_rules, care_referral_enter, care_referral_settle and care_referral_overview (20270105090000).

-- The rules in one place. The two sides now have their own amount and smallest job.
drop function public.care_referral_rules();
create function public.care_referral_rules()
returns table(friend_cents integer, friend_min_total_cents integer, reward_cents integer, reward_min_total_cents integer,
  reward_months integer, rewards_per_year integer)
language sql immutable security invoker set search_path = '' as $$ select 2000, 20000, 2500, 25000, 12, 10 $$;
revoke all on function public.care_referral_rules() from public, anon, authenticated, service_role;

-- As before, with the friend's amounts.
create or replace function public.care_referral_enter(p_journey uuid, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  referrer uuid;
  existing public.care_referrals;
  rules record;
  credit uuid;
begin
  perform public.care_credit_lock_booking(p_journey);
  select c.user_id into referrer from public.care_referral_codes c
    where c.code = regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g');
  if referrer is null then raise exception 'REFERRAL_CODE_UNKNOWN' using errcode = 'P0001'; end if;
  if public.care_referral_is_own(p_journey, referrer) or public.care_referral_is_technician(p_journey, referrer) then
    raise exception 'REFERRAL_OWN_CODE' using errcode = 'P0001';
  end if;
  if not public.care_referral_is_new(p_journey) then raise exception 'REFERRAL_NOT_NEW' using errcode = 'P0001'; end if;
  select * into rules from public.care_referral_rules();
  if exists (select 1 from public.care_journeys j join public.care_reviewed_quotes q on q.id = j.selected_quote_id
    where j.id = p_journey and q.total_price_cents < rules.friend_min_total_cents) then
    raise exception 'REFERRAL_TOO_SMALL' using errcode = 'P0001';
  end if;
  select * into existing from public.care_referrals f where f.journey_id = p_journey;
  if found then
    update public.care_referrals set referrer_user_id = referrer where journey_id = p_journey;
    return;
  end if;
  -- Tied to this booking, so it only has to outlast it.
  insert into public.care_credits(kind, amount_cents, min_total_cents, expires_at)
    values ('referral_friend', rules.friend_cents, rules.friend_min_total_cents, clock_timestamp() + make_interval(months => rules.reward_months))
    returning id into credit;
  insert into public.care_referrals(journey_id, referrer_user_id, friend_credit_id) values (p_journey, referrer, credit);
  perform public.care_credit_apply(p_journey, credit);
end;
$$;

-- As before, with the referrer's own smallest job.
create or replace function public.care_referral_settle() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  referral public.care_referrals;
  rules record;
  credit uuid;
begin
  select f.* into referral from public.care_referrals f
    join public.care_booking_credits b on b.journey_id = f.journey_id and b.credit_id = f.friend_credit_id and b.status = 'used'
    join public.care_payments p on p.journey_id = f.journey_id and p.status = 'held'
    where f.journey_id = new.id and f.settled_at is null;
  if not found then return null; end if;
  select * into rules from public.care_referral_rules();
  -- One at a time for each referrer, so two friends confirming together can't pass the limit.
  perform 1 from public.care_referral_codes c where c.user_id = referral.referrer_user_id for update;
  if not public.care_referral_is_technician(new.id, referral.referrer_user_id)
    and (select count(*) from public.care_credits c where c.kind = 'referral_reward' and c.owner_user_id = referral.referrer_user_id
      and c.voided_at is null and c.created_at > clock_timestamp() - interval '1 year') < rules.rewards_per_year then
    insert into public.care_credits(kind, owner_user_id, amount_cents, min_total_cents, expires_at)
      values ('referral_reward', referral.referrer_user_id, rules.reward_cents, rules.reward_min_total_cents,
        clock_timestamp() + make_interval(months => rules.reward_months))
      returning id into credit;
  end if;
  update public.care_referrals set settled_at = clock_timestamp(), reward_credit_id = credit where journey_id = new.id;
  return null;
end;
$$;

-- As before, and also says what the friend gets and the smallest job for a reward.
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
    -- Friends who have paid with the code and whose job isn't confirmed yet.
    'friends_waiting', (select count(*) from public.care_referrals f
      join public.care_booking_credits b on b.journey_id = f.journey_id and b.credit_id = f.friend_credit_id and b.status = 'used'
      where f.referrer_user_id = p_user and f.settled_at is null),
    'rewards', coalesce((select jsonb_agg(jsonb_build_object('amount_cents', c.amount_cents, 'expires_at', c.expires_at,
        'state', case
          when exists (select 1 from public.care_booking_credits b where b.credit_id = c.id and b.status = 'used') then 'used'
          when c.voided_at is not null then 'cancelled'
          when c.expires_at <= clock_timestamp() then 'expired' else 'ready' end) order by c.created_at desc, c.id)
      from public.care_credits c where c.kind = 'referral_reward' and c.owner_user_id = p_user), '[]'::jsonb));
end;
$$;

commit;
