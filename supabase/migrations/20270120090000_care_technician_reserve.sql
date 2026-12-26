begin;

-- The technician's warranty reserve (Marcel, 26 December 2026, D-024). Part of each payout is kept until the reserve
-- reaches its cap, so Skycar can pay someone else to redo work the technician won't or can't put right.
-- The app only keeps money while TECHNICIAN_RESERVE is on, and only from technicians who agreed to it.
-- This script only adds: no existing function, trigger, table or check is changed.

-- The terms each technician agreed to. Changing them for everyone later needs a new agreement.
create table public.care_reserve_agreements (
  expert_id uuid primary key references public.care_experts(id) on delete restrict,
  percent integer not null check (percent between 1 and 100),
  cap_cents integer not null check (cap_cents > 0),
  agreed_by uuid not null references auth.users(id),
  agreed_at timestamptz not null default clock_timestamp()
);

-- What was kept from each payout, decided once: zero is a decision too. A retry must send Stripe the same amount.
create table public.care_reserve_holds (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.care_experts(id) on delete restrict,
  journey_id uuid not null references public.care_journeys(id) on delete restrict,
  payout_id uuid unique references public.care_payouts(id) on delete restrict,
  extra_work_id uuid unique references public.care_extra_work(id) on delete restrict,
  amount_cents integer not null check (amount_cents >= 0),
  created_at timestamptz not null default clock_timestamp(),
  check ((payout_id is null) <> (extra_work_id is null))
);
create index care_reserve_holds_expert_idx on public.care_reserve_holds(expert_id);

-- Money that left the reserve. Staff pay it outside the app and record it here.
create table public.care_reserve_movements (
  -- Chosen by the page, so sending the same form twice saves it once.
  id uuid primary key,
  expert_id uuid not null references public.care_reserve_agreements(expert_id) on delete restrict,
  kind text not null check (kind in ('used', 'released')),
  amount_cents integer not null check (amount_cents > 0),
  journey_id uuid references public.care_journeys(id) on delete restrict,
  note text not null check (length(btrim(note)) between 5 and 300),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  check ((kind = 'used') = (journey_id is not null))
);
create index care_reserve_movements_expert_idx on public.care_reserve_movements(expert_id);

alter table public.care_reserve_agreements enable row level security;
alter table public.care_reserve_holds enable row level security;
alter table public.care_reserve_movements enable row level security;
revoke all on public.care_reserve_agreements, public.care_reserve_holds, public.care_reserve_movements from public, anon, authenticated, service_role;
grant select on public.care_reserve_holds to service_role;

-- Every hold with whether its payout has reached the technician. Until then nothing has been kept, but it still
-- counts towards the cap unless the customer is getting their money back.
create view public.care_reserve_entries with (security_invoker = true) as
  select h.id, h.expert_id, h.journey_id, h.amount_cents, coalesce(o.transferred_at, x.payout_transferred_at) as kept_at,
    coalesce(p.status, x.payment_status) = 'held' as payable
  from public.care_reserve_holds h
  left join public.care_payouts o on o.id = h.payout_id
  left join public.care_payments p on p.id = o.payment_id
  left join public.care_extra_work x on x.id = h.extra_work_id
  where h.amount_cents > 0;
revoke all on public.care_reserve_entries from public, anon, authenticated, service_role;

create function public.care_reserve_balance(p_expert uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select (coalesce((select sum(e.amount_cents) from public.care_reserve_entries e where e.expert_id = p_expert and e.kept_at is not null), 0)
    - coalesce((select sum(m.amount_cents) from public.care_reserve_movements m where m.expert_id = p_expert), 0))::integer
$$;

-- How much to keep from the payout that the caller has just claimed. p_reconcile: an earlier send may have used the
-- full amount, so a payout that has no decision yet is then left whole.
create function public.care_reserve_hold(p_payout uuid, p_extra uuid, p_on boolean, p_reconcile boolean) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  agreement public.care_reserve_agreements;
  expert uuid;
  journey uuid;
  amount integer;
  room integer;
  kept integer := 0;
begin
  if (p_payout is null) = (p_extra is null) or p_on is null or p_reconcile is null then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if p_payout is not null then
    select o.expert_id, o.journey_id, o.amount_cents into expert, journey, amount from public.care_payouts o where o.id = p_payout for update;
  else
    select x.expert_id, x.journey_id, x.technician_price_cents + x.payout_gst_cents into expert, journey, amount
      from public.care_extra_work x where x.id = p_extra for update;
  end if;
  if amount is null then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  -- One at a time for each technician, so two payouts can't both fill the last of the cap.
  select * into agreement from public.care_reserve_agreements where expert_id = expert for update;
  select h.amount_cents into kept from public.care_reserve_holds h where h.payout_id = p_payout or h.extra_work_id = p_extra;
  if found then return kept; end if;
  kept := 0;
  if p_on and not p_reconcile and agreement.expert_id is not null then
    room := agreement.cap_cents - public.care_reserve_balance(expert)
      - coalesce((select sum(e.amount_cents) from public.care_reserve_entries e where e.expert_id = expert and e.kept_at is null and e.payable), 0)::integer;
    -- Always leaves something to send: Stripe can't transfer nothing.
    kept := greatest(least((amount::bigint * agreement.percent / 100)::integer, room, amount - 1), 0);
  end if;
  insert into public.care_reserve_holds(expert_id, journey_id, payout_id, extra_work_id, amount_cents) values (expert, journey, p_payout, p_extra, kept);
  return kept;
end $$;

-- When what is left can go back: no jobs to come, no problem still open, and the last promise to a customer (care_aftercare) has ended.
create function public.care_reserve_release(p_expert uuid) returns table(open_jobs integer, release_from timestamptz)
language sql stable security definer set search_path = '' as $$
  select count(*) filter (where j.state not in ('completed', 'cancelled')
      or exists (select 1 from public.care_work_problems w where w.journey_id = j.id and w.status <> 'closed'))::integer,
    max(greatest((a.ends->>'guarantee_until')::timestamptz, (a.ends->>'warranty_until')::timestamptz))
  from public.care_journeys j
  cross join lateral (select case when j.state = 'completed' then public.care_aftercare(j.id) end as ends) a
  where j.expert_id = p_expert
$$;

create function public.care_reserve_view(p_expert uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'percent', coalesce(a.percent, 10), 'cap_cents', coalesce(a.cap_cents, 100000), 'agreed_at', a.agreed_at,
    'balance_cents', public.care_reserve_balance(e.id), 'open_jobs', r.open_jobs, 'release_from', r.release_from,
    'entries', (select coalesce(jsonb_agg(to_jsonb(item) order by item.at desc), '[]') from (
      select 'kept' as kind, k.amount_cents, k.kept_at as at, null::text as note from public.care_reserve_entries k where k.expert_id = e.id and k.kept_at is not null
      union all select m.kind, m.amount_cents, m.created_at, m.note from public.care_reserve_movements m where m.expert_id = e.id
      order by 3 desc limit 50) item))
  from public.care_experts e
  left join public.care_reserve_agreements a on a.expert_id = e.id
  cross join lateral public.care_reserve_release(e.id) r
  where e.id = p_expert
$$;

-- The signed-in technician's own reserve, after agreeing to it when p_agree is true. These are Marcel's terms.
create function public.care_technician_reserve(p_actor uuid, p_agree boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  expert uuid;
begin
  select a.expert_id into expert from public.care_technician_accounts a
    join public.user_roles r on r.user_id = a.user_id and r.role = 'technician' where a.user_id = p_actor and a.active;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_agree then
    insert into public.care_reserve_agreements(expert_id, percent, cap_cents, agreed_by) values (expert, 10, 100000, p_actor) on conflict do nothing;
    if found then
      insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
        values (p_actor, 'care.reserve_agreed', 'care_expert', expert::text, jsonb_build_object('percent', 10, 'cap_cents', 100000));
    end if;
  end if;
  return public.care_reserve_view(expert);
end $$;

create function public.care_list_reserves(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  return (select coalesce(jsonb_agg(public.care_reserve_view(e.id) || jsonb_build_object('expert_id', e.id, 'business_name', e.business_name,
      -- Jobs a customer reported, which is what the reserve is for.
      'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', w.journey_id, 'details', left(w.details, 80), 'reported_at', w.created_at) order by w.created_at desc), '[]')
        from (select distinct on (p.journey_id) p.* from public.care_work_problems p join public.care_journeys j on j.id = p.journey_id
          where j.expert_id = e.id order by p.journey_id, p.round desc) w)) order by e.business_name, e.id), '[]')
    from public.care_experts e
    where e.active and exists (select 1 from public.care_technician_accounts t where t.expert_id = e.id and t.active)
      or exists (select 1 from public.care_reserve_agreements a where a.expert_id = e.id));
end $$;

-- Staff record money they paid out of the reserve: to redo a reported job, or back to the technician.
create function public.care_reserve_move(p_actor uuid, p_id uuid, p_expert uuid, p_kind text, p_amount_cents integer, p_journey uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  saved public.care_reserve_movements;
  release record;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_id is null or p_kind is null or p_kind not in ('used', 'released') or coalesce(p_amount_cents, 0) < 1
    or length(btrim(coalesce(p_note, ''))) not between 5 and 300 or (p_kind = 'used') <> (p_journey is not null) then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  perform 1 from public.care_reserve_agreements where expert_id = p_expert for update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select * into saved from public.care_reserve_movements where id = p_id;
  if found then
    if (saved.expert_id, saved.kind, saved.amount_cents, saved.note) is distinct from (p_expert, p_kind, p_amount_cents, btrim(p_note)) or saved.journey_id is distinct from p_journey then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return;
  end if;
  if p_kind = 'used' and not exists (select 1 from public.care_work_problems w join public.care_journeys j on j.id = w.journey_id
    where w.journey_id = p_journey and j.expert_id = p_expert) then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if p_kind = 'released' then
    select * into release from public.care_reserve_release(p_expert);
    if release.open_jobs > 0 or release.release_from > clock_timestamp() then
      raise exception using errcode = 'P0001', message = 'RESERVE_STILL_NEEDED'; end if;
  end if;
  if p_amount_cents > public.care_reserve_balance(p_expert) then
    raise exception using errcode = 'P0001', message = 'RESERVE_TOO_SMALL'; end if;
  insert into public.care_reserve_movements(id, expert_id, kind, amount_cents, journey_id, note, created_by)
    values (p_id, p_expert, p_kind, p_amount_cents, p_journey, btrim(p_note), p_actor);
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.reserve_' || p_kind, 'care_expert', p_expert::text, jsonb_build_object('amount_cents', p_amount_cents, 'journey_id', p_journey));
end $$;

-- All technicians' reserves together, for the staff dashboard.
create function public.care_reserves_total() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(public.care_reserve_balance(a.expert_id)), 0)::bigint from public.care_reserve_agreements a
$$;

do $$
declare fn text;
begin
  foreach fn in array array['care_reserve_balance(uuid)', 'care_reserve_release(uuid)', 'care_reserve_view(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', fn);
  end loop;
  foreach fn in array array['care_reserve_hold(uuid,uuid,boolean,boolean)', 'care_technician_reserve(uuid,boolean)', 'care_list_reserves(uuid)',
    'care_reserve_move(uuid,uuid,uuid,text,integer,uuid,text)', 'care_reserves_total()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end $$;

commit;
