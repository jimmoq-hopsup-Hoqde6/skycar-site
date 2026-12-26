begin;

-- Which sample pictures Skycar has saved, by make, model, year and colour, so the same look isn't paid for twice.
-- The files are in private-media/car-pictures. A null mime_type means the picture company has no such car. Nothing here says who has one.
create table public.car_pictures (
  look text primary key check (length(look) between 5 and 200),
  mime_type text check (mime_type in ('image/webp','image/png')),
  checked_at timestamptz not null default clock_timestamp()
);
create index car_pictures_checked_at_idx on public.car_pictures(checked_at);

-- Only the server uses this.
alter table public.car_pictures enable row level security;
revoke all on public.car_pictures from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.car_pictures to service_role;

commit;
