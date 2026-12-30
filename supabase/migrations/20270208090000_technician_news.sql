begin;

-- News from Skycar to its technicians (docs/TECHNICIAN_NEWS.md). Only adds.
-- audience: 'all', or one trade, using the same names as care_experts.services. areas: the states it is for, or none for everywhere.
-- ends_on is the last day it is shown, in Adelaide.
create table public.technician_news (
  id uuid primary key,
  kind text not null check (kind in ('update','product','discount','spotlight','milestone')),
  audience text not null check (audience in ('all','repair','cleaning')),
  areas text[] not null default '{}' check (areas <@ array['SA','VIC','NSW','QLD','WA','TAS','ACT','NT'] and array_position(areas, null) is null),
  title text not null check (title = btrim(title) and length(title) between 3 and 100),
  body text not null check (body = btrim(body) and length(body) between 3 and 1500),
  link text check (link ~ '^https://[^[:space:]]+$' and length(link) <= 500),
  ends_on date,
  created_by uuid references auth.users(id) on delete set null,
  published_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  removed_at timestamptz
);
create index technician_news_published_idx on public.technician_news(published_at desc) where removed_at is null;
create index technician_news_created_by_idx on public.technician_news(created_by);

create function public.technician_news_view(n public.technician_news) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('id', n.id, 'kind', n.kind, 'audience', n.audience, 'areas', n.areas, 'title', n.title, 'body', n.body,
    'link', n.link, 'ends_on', n.ends_on, 'published_at', n.published_at)
$$;

-- The state a postcode is in, so nobody has to set where they work twice. Border towns can be in the next state's range.
create function public.technician_news_area(p_postcode text) returns text
language sql immutable set search_path = '' as $$
  select case when p_postcode !~ '^[0-9]{4}$' then null
    when p_postcode between '0200' and '0299' or p_postcode between '2600' and '2618' or p_postcode between '2900' and '2920' then 'ACT'
    when p_postcode between '0800' and '0999' then 'NT'
    else case left(p_postcode, 1) when '1' then 'NSW' when '2' then 'NSW' when '3' then 'VIC' when '8' then 'VIC' when '4' then 'QLD' when '9' then 'QLD'
      when '5' then 'SA' when '6' then 'WA' when '7' then 'TAS' end end
$$;

-- What a signed-in technician reads: the newest 50 posts for where they work and for every trade, and their own trades, so the page can open on those.
create function public.technician_news_read(p_actor uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare trades text[]; places text[];
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select e.services, array(select distinct public.technician_news_area(p) from unnest(e.postcodes) p where public.technician_news_area(p) is not null)
    into trades, places from public.care_experts e join public.care_technician_accounts a on a.expert_id = e.id
    where a.user_id = p_actor and a.active and e.active;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  return jsonb_build_object('services', trades, 'posts', (select coalesce(jsonb_agg(public.technician_news_view(n) order by n.published_at desc, n.id), '[]')
    from (select * from public.technician_news where removed_at is null and (areas = '{}' or areas && places)
      and (ends_on is null or ends_on >= (clock_timestamp() at time zone 'Australia/Adelaide')::date)
      order by published_at desc, id limit 50) n));
end $$;

-- Staff see the newest 100, with the ones that have ended.
create function public.technician_news_list(p_actor uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return (select coalesce(jsonb_agg(public.technician_news_view(n) order by n.published_at desc, n.id), '[]')
    from (select * from public.technician_news where removed_at is null order by published_at desc, id limit 100) n);
end $$;

-- Publishes a post, or changes it. The page chooses the id, so sending the same post twice on a weak signal publishes it once.
create function public.technician_news_save(p_actor uuid, p_id uuid, p_kind text, p_audience text, p_areas text[], p_title text, p_body text, p_link text, p_ends_on date)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare saved public.technician_news;
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  begin
    insert into public.technician_news as n (id, kind, audience, areas, title, body, link, ends_on, created_by)
      values (p_id, p_kind, p_audience, p_areas, btrim(p_title), btrim(p_body), p_link, p_ends_on, p_actor)
      on conflict (id) do update set kind = excluded.kind, audience = excluded.audience, areas = excluded.areas, title = excluded.title, body = excluded.body,
        link = excluded.link, ends_on = excluded.ends_on, updated_at = clock_timestamp()
        where n.removed_at is null
      returning * into saved;
  exception when check_violation or not_null_violation then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end;
  if saved.id is null then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'technician_news.save', 'technician_news', p_id::text, jsonb_build_object('kind', p_kind, 'audience', p_audience, 'areas', p_areas));
  return public.technician_news_view(saved);
end $$;

-- Taking a post down twice is fine: it is down either way.
create function public.technician_news_remove(p_actor uuid, p_id uuid) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  update public.technician_news set removed_at = clock_timestamp() where id = p_id and removed_at is null;
  if not found then
    if not exists (select 1 from public.technician_news where id = p_id) then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
    return;
  end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'technician_news.remove', 'technician_news', p_id::text, '{}');
end $$;

alter table public.technician_news enable row level security;
revoke all on public.technician_news from public, anon, authenticated, service_role;
grant select, insert, update on public.technician_news to service_role;
revoke all on function public.technician_news_view(public.technician_news), public.technician_news_area(text), public.technician_news_read(uuid), public.technician_news_list(uuid),
  public.technician_news_save(uuid, uuid, text, text, text[], text, text, text, date), public.technician_news_remove(uuid, uuid) from public, anon, authenticated;
grant execute on function public.technician_news_view(public.technician_news), public.technician_news_area(text), public.technician_news_read(uuid), public.technician_news_list(uuid),
  public.technician_news_save(uuid, uuid, text, text, text[], text, text, text, date), public.technician_news_remove(uuid, uuid) to service_role;

commit;
