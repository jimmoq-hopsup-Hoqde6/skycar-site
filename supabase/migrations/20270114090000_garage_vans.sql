begin;

-- Garage cars can now be vans. Only the list of styles grows, in the column check and in garage_mutate_vehicle.
alter table public.vehicles drop constraint vehicles_body_style_check;
alter table public.vehicles add constraint vehicles_body_style_check check (body_style in ('sedan','hatch','suv','ute','van'));

-- Changes the function as it stands when this runs, so nothing another script added to it is lost. Who may call it stays the same.
do $$
declare
  current text := pg_get_functiondef('public.garage_mutate_vehicle(text,uuid,jsonb,uuid,uuid)'::regprocedure);
  styles constant text := '(''sedan'',''hatch'',''suv'',''ute'')';
begin
  if (length(current) - length(replace(current, styles, ''))) <> length(styles) then
    raise exception 'garage_mutate_vehicle does not list the car styles as expected';
  end if;
  execute replace(current, styles, '(''sedan'',''hatch'',''suv'',''ute'',''van'')');
end $$;

commit;
