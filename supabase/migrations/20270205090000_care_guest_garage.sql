begin;

-- A Garage for every customer (docs/GUEST_GARAGE.md). A booking sent without an account keeps its car beside it. Whoever
-- proves they own the email on the booking can add it to their Garage: the car, the job, its invoices and the technician
-- they kept. Never by number plate, because cars are sold.
--
-- Only adds: no existing function, table or check is changed.

-- The car as the plate lookup found it, with its plate. Kept apart from the request, which technicians see.
create table public.care_guest_cars (
  request_id uuid primary key references public.care_guest_requests(id) on delete cascade,
  car jsonb not null check (jsonb_typeof(car) = 'object' and octet_length(car::text) <= 2048),
  created_at timestamptz not null default clock_timestamp()
);
create index care_guest_cars_created_idx on public.care_guest_cars(created_at);

-- What the owner of the email said about a booking: theirs, or not.
create table public.care_guest_owners (
  request_id uuid primary key references public.care_guest_requests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  vehicle_id uuid references public.vehicles(id) on delete set null,
  mine boolean not null,
  decided_at timestamptz not null default clock_timestamp()
);
create index care_guest_owners_user_idx on public.care_guest_owners(user_id);

alter table public.care_guest_cars enable row level security;
alter table public.care_guest_owners enable row level security;
revoke all on public.care_guest_cars, public.care_guest_owners from public, anon, authenticated, service_role;
grant select on public.care_guest_owners to service_role;

-- Keeps the car of a new booking. A car nobody asked for within a year is deleted.
create function public.care_keep_guest_car(p_request uuid, p_car jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.care_guest_cars where created_at < clock_timestamp() - interval '1 year';
  insert into public.care_guest_cars(request_id, car)
    select p_request, p_car where not exists (select 1 from public.care_guest_owners where request_id = p_request)
    on conflict (request_id) do nothing;
end $$;

-- The confirmed email of a customer account, or null. Staff and technician logins have no Garage bookings.
create function public.care_customer_email(p_user uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.user_roles where user_id = p_user and role = 'customer')
    or exists (select 1 from public.user_roles where user_id = p_user and role in ('admin', 'technician')) then return null; end if;
  return (select lower(u.email) from auth.users u where u.id = p_user and u.email_confirmed_at is not null and u.email <> '');
end $$;

-- waiting: sent with this email and not answered yet. added: in this person's Garage.
create function public.care_guest_bookings(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare address text := public.care_customer_email(p_user);
begin
  return jsonb_build_object(
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'vehicle', g.payload->>'vehicle', 'service', g.payload->>'service',
        'created_at', g.created_at, 'car', c.car) order by g.created_at desc)
      from (select * from public.care_guest_requests where payload->>'email' = address
        and not exists (select 1 from public.care_guest_owners o where o.request_id = care_guest_requests.id)
        order by created_at desc limit 50) g
      left join public.care_guest_cars c on c.request_id = g.id), '[]'::jsonb),
    'added', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'vehicle', g.payload->>'vehicle', 'service', g.payload->>'service',
        'created_at', g.created_at, 'vehicle_id', o.vehicle_id, 'journey_state', coalesce(j.state, 'review'),
        'completion_review_state', j.completion_review_state,
        'payment_due', coalesce(j.state = 'scheduled', false) and not exists (
          select 1 from public.care_payments p where p.journey_id = g.id and p.status <> 'awaiting_payment')) order by g.created_at desc)
      from (select * from public.care_guest_owners where user_id = p_user and mine order by decided_at desc limit 100) o
      join public.care_guest_requests g on g.id = o.request_id
      left join public.care_journeys j on j.guest_request_id = g.id), '[]'::jsonb));
end $$;

-- "Add to my Garage" or "Not mine". Can be repeated, and changed by the same person.
create function public.care_answer_guest_booking(p_user uuid, p_request uuid, p_mine boolean, p_vehicle uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare address text := public.care_customer_email(p_user); answer public.care_guest_owners;
begin
  if p_mine is null or (p_vehicle is not null and not p_mine) then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  perform 1 from public.care_guest_requests where id = p_request and payload->>'email' = address for key share;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if p_vehicle is not null and not exists (select 1 from public.vehicles where id = p_vehicle and owner_id = p_user) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  insert into public.care_guest_owners(request_id, user_id, vehicle_id, mine) values (p_request, p_user, p_vehicle, p_mine)
    on conflict (request_id) do nothing;
  select * into answer from public.care_guest_owners where request_id = p_request for update;
  if answer.user_id <> p_user then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  -- A booking that is already in the Garage stays there: its invoice and history are too.
  if answer.mine and not p_mine then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  update public.care_guest_owners set mine = p_mine, vehicle_id = coalesce(vehicle_id, p_vehicle) where request_id = p_request returning * into answer;
  if not p_mine then return; end if;

  -- The car is in the Garage now, so the copy beside the booking is no longer needed.
  delete from public.care_guest_cars where request_id = p_request;
  update public.care_invoices set owner_user_id = p_user where journey_id = p_request and owner_user_id is null;
  update public.care_invoices set vehicle_id = answer.vehicle_id where journey_id = p_request and owner_user_id = p_user and vehicle_id is null;
  insert into public.care_saved_technicians(customer_id, expert_id, journey_id)
    select distinct p_user, s.expert_id, s.journey_id from public.care_saved_technicians s
    where s.journey_id = p_request and s.device_hash is not null on conflict do nothing;
  perform public.care_guest_history(p_request);
end $$;

-- The finished job in the car's history, once, with the same words as a job booked from the Garage.
create function public.care_guest_history(p_request uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.vehicle_history(vehicle_id, event_type, occurred_at, source, payload)
  select o.vehicle_id, 'care_service_completed', e.occurred_at, 'skycar_care',
    jsonb_build_object('journey_id', j.id, 'expert_id', j.expert_id, 'quote_id', j.selected_quote_id)
  from public.care_guest_owners o join public.care_journeys j on j.guest_request_id = o.request_id
  cross join lateral (select occurred_at from public.care_journey_events where journey_id = j.id and type = 'work_completed' order by id desc limit 1) e
  where o.request_id = p_request and o.mine and o.vehicle_id is not null
    and not exists (select 1 from public.vehicle_history h where h.vehicle_id = o.vehicle_id and h.source = 'skycar_care' and h.payload->>'journey_id' = p_request::text);
$$;

-- What happens after the booking is in the Garage goes there too.
create function public.care_guest_garage_follow() returns trigger
language plpgsql security definer set search_path = '' as $$
declare answer public.care_guest_owners;
begin
  select * into answer from public.care_guest_owners where request_id = new.journey_id and mine;
  if not found then return new; end if;
  if tg_table_name = 'care_invoices' then
    if new.owner_user_id is null then new.owner_user_id := answer.user_id; end if;
    if new.vehicle_id is null and new.owner_user_id = answer.user_id then new.vehicle_id := answer.vehicle_id; end if;
  elsif tg_table_name = 'care_saved_technicians' then
    insert into public.care_saved_technicians(customer_id, expert_id, journey_id)
      values (answer.user_id, new.expert_id, new.journey_id) on conflict do nothing;
  else
    perform public.care_guest_history(new.journey_id);
  end if;
  return new;
end $$;
create trigger care_guest_garage_invoice before insert on public.care_invoices
  for each row execute function public.care_guest_garage_follow();
create trigger care_guest_garage_technician after insert on public.care_saved_technicians
  for each row when (new.device_hash is not null) execute function public.care_guest_garage_follow();
create trigger care_guest_garage_history after insert on public.care_journey_events
  for each row when (new.type = 'work_completed') execute function public.care_guest_garage_follow();

revoke all on function public.care_keep_guest_car(uuid, jsonb), public.care_customer_email(uuid), public.care_guest_bookings(uuid),
  public.care_answer_guest_booking(uuid, uuid, boolean, uuid), public.care_guest_history(uuid), public.care_guest_garage_follow()
  from public, anon, authenticated, service_role;
grant execute on function public.care_keep_guest_car(uuid, jsonb), public.care_guest_bookings(uuid),
  public.care_answer_guest_booking(uuid, uuid, boolean, uuid) to service_role;

commit;
