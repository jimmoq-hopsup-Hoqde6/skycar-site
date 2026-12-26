begin;

-- My Jobs says when a confirmed booking still has to be paid.
-- Changes the function as it stands when this runs, so nothing another script added to it is lost. Who may call it stays the same.
do $$
declare
  current text := pg_get_functiondef('public.care_list_requests(integer,uuid,timestamptz,uuid)'::regprocedure);
  field constant text := '''journey_state'', journey_state,';
begin
  if (length(current) - length(replace(current, field, ''))) <> length(field) then
    raise exception 'care_list_requests does not list the journey state as expected';
  end if;
  execute replace(current, field, field || '
        ''payment_due'', coalesce(journey_state = ''scheduled'', false) and not exists (
          select 1 from public.care_payments p where p.journey_id = page.id and p.status <> ''awaiting_payment''),');
end $$;

commit;
