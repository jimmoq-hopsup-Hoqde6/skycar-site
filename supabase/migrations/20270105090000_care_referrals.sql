begin;

-- Referral rewards (docs/REFERRALS.md). A customer shares their code. A friend who is new to Skycar gets $20 off their
-- first job, and the customer gets $20 off a later one once the friend confirms the finished work.
-- The website only offers this while REFERRALS=on. Without codes, nothing here changes a payment.

-- The rules in one place.
create function public.care_referral_rules()
returns table(reward_cents integer, min_total_cents integer, reward_months integer, rewards_per_year integer)
language sql immutable security invoker set search_path = '' as $$ select 2000, 20000, 12, 10 $$;

create table public.care_referral_codes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  -- No letters or numbers that look alike, and nothing about the person.
  code text not null unique check (code ~ '^[A-HJKMNP-Z2-9]{8}$'),
  created_at timestamptz not null default clock_timestamp()
);

-- Which friend's booking a discount belongs to, and the reward it earned.
create table public.care_referrals (
  journey_id uuid primary key references public.care_journeys(id) on delete restrict,
  referrer_user_id uuid not null references auth.users(id),
  friend_credit_id uuid not null unique references public.care_credits(id),
  reward_credit_id uuid unique references public.care_credits(id),
  -- Set when the friend confirmed the work, whether or not a reward was due.
  settled_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (reward_credit_id is null or settled_at is not null)
);
create index care_referrals_referrer on public.care_referrals(referrer_user_id);

alter table public.care_referral_codes enable row level security;
alter table public.care_referrals enable row level security;
revoke all on public.care_referral_codes, public.care_referrals from public, anon, authenticated, service_role;

-- Who a booking is for. Emails lose capitals and "+tags", and phone numbers keep digits only, so small changes
-- don't make someone look new.
create function public.care_referral_email(p_email text) returns text
language sql immutable security invoker set search_path = '' as $$
  select nullif(regexp_replace(lower(btrim(p_email)), '\+[^@]*@', '@'), '')
$$;
create function public.care_referral_phone(p_phone text) returns text
language sql immutable security invoker set search_path = '' as $$
  select nullif(regexp_replace(regexp_replace(p_phone, '[^0-9]', '', 'g'), '^(0061|61)', '0'), '')
$$;
create function public.care_referral_people(p_journey uuid)
returns table(user_id uuid, email text, phones text[])
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select r.customer_id, public.care_referral_email(coalesce(u.email::text, g.payload ->> 'email')),
      array_remove(array[public.care_referral_phone(j.customer_details ->> 'phone'), public.care_referral_phone(g.payload ->> 'phone')], null)
    from public.care_journeys j
    left join public.care_requests r on r.id = j.account_request_id
    left join auth.users u on u.id = r.customer_id
    left join public.care_guest_requests g on g.id = j.guest_request_id
    where j.id = p_journey;
end;
$$;

-- The same person: same account, email or phone.
create function public.care_referral_same_person(p_journey uuid, p_other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.care_referral_people(p_journey) a, public.care_referral_people(p_other) b
    where a.user_id = b.user_id or a.email = b.email or a.phones && b.phones
  )
$$;

-- New to Skycar: no other booking of theirs has been paid for (a full refund doesn't count), and no other checkout
-- of theirs is open with a friend discount.
create function public.care_referral_is_new(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.care_payments p
    where p.journey_id <> p_journey and p.status in ('held', 'refunding') and public.care_referral_same_person(p_journey, p.journey_id)
  ) and not exists (
    select 1 from public.care_referrals f
    join public.care_booking_credits b on b.journey_id = f.journey_id and b.credit_id = f.friend_credit_id
    where f.journey_id <> p_journey and b.status = 'reserved' and b.reserved_at > clock_timestamp() - public.care_credit_hold()
      and public.care_referral_same_person(p_journey, f.journey_id)
  )
$$;

-- Referring yourself: the booking is the referrer's own, or shares their email or a phone number they booked with.
create function public.care_referral_is_own(p_journey uuid, p_referrer uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1 from public.care_referral_people(p_journey) f
    where f.user_id = p_referrer
      or f.email = (select public.care_referral_email(u.email::text) from auth.users u where u.id = p_referrer)
      or exists (select 1 from public.care_requests r join public.care_journeys j on j.account_request_id = r.id
        where r.customer_id = p_referrer and public.care_referral_phone(j.customer_details ->> 'phone') = any(f.phones))
  );
end;
$$;

-- Technicians can't earn from jobs they do themselves.
create function public.care_referral_is_technician(p_journey uuid, p_referrer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.care_journeys j
    join public.care_reviewed_quotes q on q.id = j.selected_quote_id
    join public.care_technician_accounts t on t.expert_id = q.expert_id
    where j.id = p_journey and t.user_id = p_referrer
  )
$$;

-- Checked again when payment starts, because all of this can change after the code is entered.
create or replace function public.care_credit_allowed(p_credit uuid, p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select f.journey_id = p_journey and public.care_referral_is_new(p_journey)
      and not public.care_referral_is_own(p_journey, f.referrer_user_id)
      and not public.care_referral_is_technician(p_journey, f.referrer_user_id)
    from public.care_referrals f where f.friend_credit_id = p_credit
  ), true)
$$;

-- A friend enters a code on their booking. A second code replaces the first until they pay.
create function public.care_referral_enter(p_journey uuid, p_code text) returns void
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
    where j.id = p_journey and q.total_price_cents < rules.min_total_cents) then
    raise exception 'REFERRAL_TOO_SMALL' using errcode = 'P0001';
  end if;
  select * into existing from public.care_referrals f where f.journey_id = p_journey;
  if found then
    update public.care_referrals set referrer_user_id = referrer where journey_id = p_journey;
    return;
  end if;
  -- Tied to this booking, so it only has to outlast it.
  insert into public.care_credits(kind, amount_cents, min_total_cents, expires_at)
    values ('referral_friend', rules.reward_cents, rules.min_total_cents, clock_timestamp() + make_interval(months => rules.reward_months))
    returning id into credit;
  insert into public.care_referrals(journey_id, referrer_user_id, friend_credit_id) values (p_journey, referrer, credit);
  perform public.care_credit_apply(p_journey, credit);
end;
$$;

-- The friend confirmed the finished work: the person who referred them earns their reward, up to the yearly limit.
create function public.care_referral_settle() returns trigger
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
      values ('referral_reward', referral.referrer_user_id, rules.reward_cents, rules.min_total_cents,
        clock_timestamp() + make_interval(months => rules.reward_months))
      returning id into credit;
  end if;
  update public.care_referrals set settled_at = clock_timestamp(), reward_credit_id = credit where journey_id = new.id;
  return null;
end;
$$;
create trigger care_referral_settle after update of completion_review_state on public.care_journeys
  for each row when (new.completion_review_state = 'confirmed' and old.completion_review_state is distinct from 'confirmed')
  execute function public.care_referral_settle();

-- The friend got their money back: the reward goes too, unless it has already been spent.
create function public.care_referral_refunded() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_credits c set voided_at = clock_timestamp()
    from public.care_referrals f
    where f.journey_id = new.journey_id and c.id = f.reward_credit_id and c.voided_at is null
      and not exists (select 1 from public.care_booking_credits b where b.credit_id = c.id and b.status = 'used');
  return null;
end;
$$;
create trigger care_referral_refunded after update of status on public.care_payments
  for each row when (new.status = 'refunded' and old.status is distinct from 'refunded')
  execute function public.care_referral_refunded();

-- The customer's own code (made on request) and rewards. Nothing here says who the friends are.
create function public.care_referral_overview(p_user uuid, p_create boolean default false) returns jsonb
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
    'reward_cents', rules.reward_cents, 'min_total_cents', rules.min_total_cents,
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

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.care_referral_rules()', 'public.care_referral_email(text)', 'public.care_referral_phone(text)',
    'public.care_referral_people(uuid)', 'public.care_referral_same_person(uuid,uuid)', 'public.care_referral_is_new(uuid)',
    'public.care_referral_is_own(uuid,uuid)', 'public.care_referral_is_technician(uuid,uuid)', 'public.care_credit_allowed(uuid,uuid)',
    'public.care_referral_enter(uuid,text)', 'public.care_referral_settle()', 'public.care_referral_refunded()',
    'public.care_referral_overview(uuid,boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
end;
$$;
grant execute on function public.care_referral_enter(uuid, text) to service_role;
grant execute on function public.care_referral_overview(uuid, boolean) to service_role;

commit;
