begin;

-- D-023: an invoice is due once the customer has signed off the work, or the job finished by itself.
-- After 7 days it is due anyway, so nobody is left without proof of what they paid.
create function public.care_invoice_due(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_journey_events e
      where e.journey_id = p_journey and e.type in ('completion_confirmed', 'completion_auto_confirmed'))
    or coalesce((select max(e.occurred_at) from public.care_journey_events e where e.journey_id = p_journey and e.type = 'work_completed'),
      (select j.updated_at from public.care_journeys j where j.id = p_journey)) < clock_timestamp() - interval '7 days'
$$;
revoke all on function public.care_invoice_due(uuid) from public, anon, authenticated, service_role;

-- Changes the function as it stands when this runs, so nothing another script added to it is lost. Who may call it stays the same.
do $$
declare
  current text := pg_get_functiondef('public.care_issue_invoices(text,text,boolean,integer)'::regprocedure);
  finished constant text := 'where j.state = ''completed'' and p.status = ''held''';
begin
  if (length(current) - length(replace(current, finished, ''))) <> length(finished) then
    raise exception 'care_issue_invoices does not pick finished jobs as expected';
  end if;
  execute replace(current, finished, finished || ' and public.care_invoice_due(j.id)');
end $$;

commit;
