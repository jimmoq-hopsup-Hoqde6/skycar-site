begin;

-- Car dealers and fleets. A business account is a normal customer account with checked business details:
-- cars stay in the Garage and jobs stay in Care, so approval changes no role and moves no data.
create table public.business_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  kind text not null check (kind in ('dealer','fleet','other')),
  business_name text not null check (length(btrim(business_name)) between 2 and 120),
  abn text not null check (abn ~ '^[0-9]{11}$'),
  contact_name text not null check (length(btrim(contact_name)) between 2 and 120),
  phone text not null check (phone ~ '^[0-9+ ()-]{8,20}$'),
  -- Bumped on every submission, so staff can only decide on the details they actually read.
  revision integer not null default 1,
  submitted_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  decision_note text check (decision_note is null or length(decision_note) between 10 and 500),
  check ((status = 'pending') = (decided_at is null)),
  check ((status = 'declined') = (decision_note is not null))
);
create index business_accounts_queue_idx on public.business_accounts(status,submitted_at);
alter table public.business_accounts enable row level security;
revoke all on public.business_accounts from public,anon,authenticated,service_role;
grant select on public.business_accounts to service_role;

create function public.business_submit_account(p_actor uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  fields constant text[] := array['kind','business_name','abn','contact_name','phone'];
  current_status text;
  saved public.business_accounts;
begin
  if p_actor is null then raise exception using errcode='P0001',message='FORBIDDEN'; end if;
  if p_payload is null or jsonb_typeof(p_payload)<>'object' or not (p_payload ?& fields) or p_payload-fields<>'{}'::jsonb
    or exists(select 1 from jsonb_each(p_payload) where jsonb_typeof(value)<>'string') then
    raise exception using errcode='P0001',message='VALIDATION_FAILED';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('business:account:'||p_actor::text,0));
  select status into current_status from public.business_accounts where user_id=p_actor for update;
  if current_status='approved' then raise exception using errcode='P0001',message='ALREADY_APPROVED'; end if;
  if not exists(select 1 from auth.users where id=p_actor and email_confirmed_at is not null)
    or not exists(select 1 from public.user_roles where user_id=p_actor and role='customer') then
    raise exception using errcode='P0001',message='FORBIDDEN';
  end if;

  insert into public.business_accounts as a (user_id,kind,business_name,abn,contact_name,phone)
    values(p_actor,p_payload->>'kind',btrim(p_payload->>'business_name'),p_payload->>'abn',
      btrim(p_payload->>'contact_name'),btrim(p_payload->>'phone'))
    on conflict(user_id) do update set kind=excluded.kind,business_name=excluded.business_name,abn=excluded.abn,
      contact_name=excluded.contact_name,phone=excluded.phone,status='pending',revision=a.revision+1,
      submitted_at=clock_timestamp(),decided_at=null,decided_by=null,decision_note=null
    returning * into saved;
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,'business.account_submitted','business_account',saved.id::text,jsonb_build_object('revision',saved.revision));
  return jsonb_build_object('status',saved.status,'revision',saved.revision);
exception
  when check_violation or not_null_violation then
    raise exception using errcode='P0001',message='VALIDATION_FAILED';
end; $$;

create function public.business_list_accounts(p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if p_actor is null or not exists(select 1 from public.user_roles where user_id=p_actor and role='admin') then
    raise exception using errcode='P0001',message='FORBIDDEN';
  end if;
  return (select coalesce(jsonb_agg(item order by pending desc,waiting_since,submitted_at desc),'[]'::jsonb) from (
    select a.status='pending' as pending,a.submitted_at,case when a.status='pending' then a.submitted_at end as waiting_since,
      to_jsonb(a)-array['user_id','decided_by']||jsonb_build_object('email',u.email,
        'cars',(select count(*) from public.vehicles v where v.owner_id=a.user_id and v.archived_at is null)) as item
    from public.business_accounts a join auth.users u on u.id=a.user_id
    order by pending desc,waiting_since,a.submitted_at desc limit 200
  ) queue);
end; $$;

create function public.business_decide_account(p_actor uuid,p_id uuid,p_revision integer,p_decision text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  account public.business_accounts;
begin
  if p_actor is null or not exists(select 1 from public.user_roles where user_id=p_actor and role='admin') then
    raise exception using errcode='P0001',message='FORBIDDEN';
  end if;
  if p_id is null or p_revision is null or p_decision is null or p_decision not in ('approved','declined')
    or (p_decision='declined' and (p_note is null or length(btrim(p_note)) not between 10 and 500))
    or (p_decision='approved' and p_note is not null) then
    raise exception using errcode='P0001',message='VALIDATION_FAILED';
  end if;
  select * into account from public.business_accounts where id=p_id for update;
  if not found then raise exception using errcode='P0001',message='NOT_FOUND'; end if;
  if account.revision<>p_revision then raise exception using errcode='P0001',message='ACCOUNT_CHANGED'; end if;
  -- Repeating the same decision (a lost response, a double click) changes nothing.
  if account.status=p_decision then return jsonb_build_object('status',account.status,'replayed',true); end if;
  if account.status<>'pending' then raise exception using errcode='P0001',message='ACCOUNT_CHANGED'; end if;
  -- The account may have become a technician account while it waited.
  if p_decision='approved' and not exists(select 1 from public.user_roles where user_id=account.user_id and role='customer') then
    raise exception using errcode='P0001',message='NOT_CUSTOMER';
  end if;
  update public.business_accounts set status=p_decision,decided_at=clock_timestamp(),decided_by=p_actor,
    decision_note=case when p_decision='declined' then btrim(p_note) end where id=p_id;
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,'business.account_'||p_decision,'business_account',p_id::text,jsonb_build_object('revision',p_revision));
  return jsonb_build_object('status',p_decision,'replayed',false);
end; $$;

revoke all on function public.business_submit_account(uuid,jsonb),public.business_list_accounts(uuid),
  public.business_decide_account(uuid,uuid,integer,text,text) from public,anon,authenticated;
grant execute on function public.business_submit_account(uuid,jsonb),public.business_list_accounts(uuid),
  public.business_decide_account(uuid,uuid,integer,text,text) to service_role;
commit;
