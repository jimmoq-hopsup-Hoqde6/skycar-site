begin;

-- Technicians apply from their own confirmed account. Only Skycar staff can approve, and approval is
-- the single transaction that creates the expert, grants the technician role and links the account.
create table public.care_technician_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  contact_name text not null check (length(btrim(contact_name)) between 2 and 120),
  phone text not null check (phone ~ '^[0-9+ ()-]{8,20}$'),
  abn text not null check (abn ~ '^[0-9]{11}$'),
  business_name text not null check (length(btrim(business_name)) between 2 and 120),
  description text not null check (length(btrim(description)) between 10 and 1000),
  services text[] not null check (cardinality(services) between 1 and 2 and services <@ array['cleaning','repair']::text[]
    and array_position(services,null) is null),
  postcodes text[] not null check (cardinality(postcodes) between 1 and 100 and array_position(postcodes,null) is null),
  insurer text not null check (length(btrim(insurer)) between 2 and 120),
  insurance_policy_number text not null check (length(btrim(insurance_policy_number)) between 2 and 60),
  insurance_valid_until date not null,
  -- Bumped on every submission, so staff can only decide on the details they actually read.
  revision integer not null default 1,
  submitted_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  decision_note text check (decision_note is null or length(decision_note) between 10 and 500),
  expert_id uuid references public.care_experts(id),
  check ((status = 'pending') = (decided_at is null)),
  check ((status = 'approved') = (expert_id is not null)),
  check (status <> 'declined' or decision_note is not null)
);
create index care_technician_applications_queue_idx on public.care_technician_applications(status,submitted_at);
alter table public.care_technician_applications enable row level security;
revoke all on public.care_technician_applications from public,anon,authenticated,service_role;
grant select on public.care_technician_applications to service_role;

create function public.care_submit_technician_application(p_actor uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  fields constant text[] := array['contact_name','phone','abn','business_name','description','services','postcodes',
    'insurer','insurance_policy_number','insurance_valid_until'];
  existing public.care_technician_applications;
  services text[];
  postcodes text[];
  insurance_date date;
  saved public.care_technician_applications;
begin
  if p_actor is null then raise exception using errcode='P0001',message='FORBIDDEN'; end if;
  if p_payload is null or jsonb_typeof(p_payload)<>'object' or not (p_payload ?& fields) or p_payload-fields<>'{}'::jsonb
    or jsonb_typeof(p_payload->'services')<>'array' or jsonb_typeof(p_payload->'postcodes')<>'array'
    or exists(select 1 from jsonb_each(p_payload) where key not in ('services','postcodes') and jsonb_typeof(value)<>'string')
    or p_payload->>'insurance_valid_until' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception using errcode='P0001',message='VALIDATION_FAILED';
  end if;
  select array_agg(distinct value order by value) into services from jsonb_array_elements_text(p_payload->'services') value;
  select array_agg(distinct value order by value) into postcodes from jsonb_array_elements_text(p_payload->'postcodes') value;
  if exists(select 1 from unnest(postcodes) value where value is null or value !~ '^[0-9]{4}$') then
    raise exception using errcode='P0001',message='VALIDATION_FAILED';
  end if;
  insurance_date:=(p_payload->>'insurance_valid_until')::date;
  if insurance_date<(clock_timestamp() at time zone 'Australia/Adelaide')::date then
    raise exception using errcode='P0001',message='INSURANCE_EXPIRED';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('care:technician-application:'||p_actor::text,0));
  select * into existing from public.care_technician_applications where user_id=p_actor for update;
  if existing.status='approved' then raise exception using errcode='P0001',message='ALREADY_APPROVED'; end if;
  if not exists(select 1 from auth.users where id=p_actor and email_confirmed_at is not null)
    or not exists(select 1 from public.user_roles where user_id=p_actor and role='customer')
    or exists(select 1 from public.user_roles where user_id=p_actor and role in ('technician','admin')) then
    raise exception using errcode='P0001',message='FORBIDDEN';
  end if;
  -- A technician can't also confirm their own customer bookings, so the two accounts stay separate.
  if exists(select 1 from public.care_requests where customer_id=p_actor) then
    raise exception using errcode='P0001',message='ACCOUNT_HAS_BOOKINGS';
  end if;

  insert into public.care_technician_applications as a (user_id,contact_name,phone,abn,business_name,description,
      services,postcodes,insurer,insurance_policy_number,insurance_valid_until)
    values(p_actor,btrim(p_payload->>'contact_name'),btrim(p_payload->>'phone'),p_payload->>'abn',btrim(p_payload->>'business_name'),
      btrim(p_payload->>'description'),services,postcodes,btrim(p_payload->>'insurer'),btrim(p_payload->>'insurance_policy_number'),insurance_date)
    on conflict(user_id) do update set contact_name=excluded.contact_name,phone=excluded.phone,abn=excluded.abn,
      business_name=excluded.business_name,description=excluded.description,services=excluded.services,postcodes=excluded.postcodes,
      insurer=excluded.insurer,insurance_policy_number=excluded.insurance_policy_number,insurance_valid_until=excluded.insurance_valid_until,
      status='pending',revision=a.revision+1,submitted_at=clock_timestamp(),decided_at=null,decided_by=null,decision_note=null
    returning * into saved;
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,'care.technician_application_submitted','care_technician_application',saved.id::text,jsonb_build_object('revision',saved.revision));
  return jsonb_build_object('status',saved.status,'revision',saved.revision);
exception
  when invalid_datetime_format or datetime_field_overflow or check_violation or not_null_violation then
    raise exception using errcode='P0001',message='VALIDATION_FAILED';
end; $$;

create function public.care_list_technician_applications(p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_actor is null or not exists(select 1 from public.user_roles where user_id=p_actor and role='admin') then
    raise exception using errcode='P0001',message='FORBIDDEN';
  end if;
  return (select coalesce(jsonb_agg(item order by pending desc,submitted_at),'[]'::jsonb) from (
    select a.status='pending' as pending,a.submitted_at,
      to_jsonb(a)-array['user_id','decided_by','expert_id']||jsonb_build_object('email',u.email) as item
    from public.care_technician_applications a join auth.users u on u.id=a.user_id
    order by a.status='pending' desc,case when a.status='pending' then a.submitted_at end,a.submitted_at desc limit 100
  ) queue);
end; $$;

create function public.care_decide_technician_application(p_actor uuid,p_id uuid,p_revision integer,p_decision text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  application public.care_technician_applications;
  new_expert uuid;
begin
  if p_actor is null or not exists(select 1 from public.user_roles where user_id=p_actor and role='admin') then
    raise exception using errcode='P0001',message='FORBIDDEN';
  end if;
  if p_id is null or p_revision is null or p_decision is null or p_decision not in ('approved','declined')
    or (p_decision='declined' and (p_note is null or length(btrim(p_note)) not between 10 and 500))
    or (p_decision='approved' and p_note is not null) then
    raise exception using errcode='P0001',message='VALIDATION_FAILED';
  end if;
  select * into application from public.care_technician_applications where id=p_id for update;
  if not found then raise exception using errcode='P0001',message='NOT_FOUND'; end if;
  if application.revision<>p_revision then raise exception using errcode='P0001',message='APPLICATION_CHANGED'; end if;
  -- Repeating the same decision (a lost response, a double click) changes nothing.
  if application.status=p_decision then return jsonb_build_object('status',application.status,'replayed',true); end if;
  if application.status<>'pending' then raise exception using errcode='P0001',message='APPLICATION_CHANGED'; end if;

  if p_decision='approved' then
    if application.insurance_valid_until<(clock_timestamp() at time zone 'Australia/Adelaide')::date then
      raise exception using errcode='P0001',message='INSURANCE_EXPIRED';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('care:technician-link',0));
    perform 1 from public.user_roles where user_id=application.user_id for update;
    if exists(select 1 from public.user_roles where user_id=application.user_id and role in ('technician','admin'))
      or exists(select 1 from public.care_technician_accounts where user_id=application.user_id) then
      raise exception using errcode='P0001',message='LINK_CONFLICT';
    end if;
    if exists(select 1 from public.care_requests where customer_id=application.user_id) then
      raise exception using errcode='P0001',message='ACCOUNT_HAS_BOOKINGS';
    end if;
    insert into public.care_experts(business_name,description,services,postcodes,insurance_valid_until)
      values(application.business_name,application.description,application.services,application.postcodes,application.insurance_valid_until)
      returning id into new_expert;
    delete from public.user_roles where user_id=application.user_id and role='customer';
    insert into public.user_roles(user_id,role) values(application.user_id,'technician');
    insert into public.care_technician_accounts(expert_id,user_id) values(new_expert,application.user_id);
  end if;
  update public.care_technician_applications set status=p_decision,decided_at=clock_timestamp(),decided_by=p_actor,
    decision_note=case when p_decision='declined' then btrim(p_note) end,expert_id=new_expert where id=p_id;
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,'care.technician_application_'||p_decision,'care_technician_application',p_id::text,
      jsonb_build_object('revision',p_revision,'expert_id',new_expert));
  return jsonb_build_object('status',p_decision,'replayed',false);
end; $$;

revoke all on function public.care_submit_technician_application(uuid,jsonb),public.care_list_technician_applications(uuid),
  public.care_decide_technician_application(uuid,uuid,integer,text,text) from public,anon,authenticated;
grant execute on function public.care_submit_technician_application(uuid,jsonb),public.care_list_technician_applications(uuid),
  public.care_decide_technician_application(uuid,uuid,integer,text,text) to service_role;
commit;
