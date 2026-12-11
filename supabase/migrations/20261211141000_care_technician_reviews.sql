begin;
create table public.care_technician_reviews (
  journey_id uuid primary key references public.care_journeys,
  expert_id uuid not null references public.care_experts,
  stars smallint not null check (stars between 1 and 5),
  comment text not null check (length(comment)<=500),
  created_at timestamptz not null default now()
);
create index care_technician_reviews_profile on public.care_technician_reviews(expert_id,created_at desc);
alter table public.care_technician_reviews enable row level security;
revoke all on public.care_technician_reviews from public,anon,authenticated,service_role;

create function public.care_write_technician_review(p_journey uuid,p_actor uuid,p_guest_key uuid,p_stars integer,p_comment text)
returns void language plpgsql security definer set search_path='' as $$
declare j public.care_journeys;
begin
  select * into j from public.care_journeys where id=p_journey for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if j.account_request_id is not null then
    if p_guest_key is not null or not exists(select 1 from public.care_requests c join public.vehicles v on v.id=c.vehicle_id
      join public.user_roles u on u.user_id=c.customer_id and u.role='customer'
      where c.id=j.account_request_id and v.owner_id=p_actor and v.archived_at is null and c.customer_id=p_actor)
      or exists(select 1 from public.user_roles where user_id=p_actor and role in ('admin','technician')) then raise exception 'NOT_FOUND'; end if;
  elsif p_actor is not null or not exists(select 1 from public.care_guest_requests g where g.id=j.guest_request_id and g.idempotency_key=p_guest_key)
    then raise exception 'NOT_FOUND';
  end if;
  if j.state<>'completed' or j.completion_review_state is distinct from 'confirmed' or not public.care_work_confirmed(j.id,j.expert_id)
    then raise exception 'INVALID_TRANSITION'; end if;
  if p_stars is null or p_stars not between 1 and 5 or p_comment is null or length(p_comment)>500 then raise exception 'VALIDATION_FAILED'; end if;
  insert into public.care_technician_reviews(journey_id,expert_id,stars,comment)
    values(j.id,j.expert_id,p_stars,btrim(p_comment)) on conflict(journey_id) do nothing;
  if not found and not exists(select 1 from public.care_technician_reviews where journey_id=j.id and stars=p_stars and comment=btrim(p_comment))
    then raise exception 'REVIEW_EXISTS'; end if;
end $$;

create function public.care_rating_state(p_journey uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('expert',q.expert_name,'expert_id',j.expert_id,
   'eligible',j.state='completed' and j.completion_review_state='confirmed' and public.care_work_confirmed(j.id,j.expert_id),
   'submitted',r.journey_id is not null)
 from public.care_journeys j join public.care_reviewed_quotes q on q.id=j.selected_quote_id
 left join public.care_technician_reviews r on r.journey_id=j.id where j.id=p_journey
$$;
-- Public projection deliberately has no customer identity, job ID, addresses or photos.
create function public.care_review_profile(p_expert uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('name',e.business_name,'count',(select count(*) from public.care_technician_reviews where expert_id=e.id),
   'average',(select round(avg(stars),1) from public.care_technician_reviews where expert_id=e.id),
   'reviews',coalesce((select jsonb_agg(to_jsonb(v) order by v.created_at desc) from
     (select stars,comment,created_at from public.care_technician_reviews where expert_id=e.id order by created_at desc,journey_id limit 20) v),'[]'::jsonb))
 from public.care_experts e where e.id=p_expert and e.active
$$;
revoke all on function public.care_write_technician_review(uuid,uuid,uuid,integer,text),public.care_rating_state(uuid),public.care_review_profile(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.care_write_technician_review(uuid,uuid,uuid,integer,text),public.care_rating_state(uuid),public.care_review_profile(uuid)
 to service_role;
commit;
