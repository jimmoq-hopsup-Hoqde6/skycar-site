begin;

-- A second way to apply (D-032): a sole trader with their own ABN and no business name. The checks, the staff approval and
-- everything after it stay the same. business_name holds the name customers see, such as "Sam E.".
alter table public.care_technician_applications add column applicant_kind text not null default 'business'
  check (applicant_kind in ('business','contractor'));

-- Every new submission is a business one unless care_submit_contractor_application says otherwise, so a contractor who applies
-- again with a business name never keeps the old kind.
create function public.care_application_kind_reset() returns trigger language plpgsql set search_path='' as $$
begin
  if new.revision<>old.revision then new.applicant_kind:='business'; end if;
  return new;
end; $$;
create trigger care_application_kind_reset before update on public.care_technician_applications
  for each row execute function public.care_application_kind_reset();

create function public.care_submit_contractor_application(p_actor uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare submitted jsonb;
begin
  submitted:=public.care_submit_technician_application(p_actor,p_payload);
  update public.care_technician_applications set applicant_kind='contractor' where user_id=p_actor;
  return submitted;
end; $$;

revoke all on function public.care_application_kind_reset(),public.care_submit_contractor_application(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.care_submit_contractor_application(uuid,jsonb) to service_role;
commit;
