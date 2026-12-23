begin;

-- The car a paid plate lookup found, kept for a while so the same plate isn't paid for twice.
-- `plate` is a keyed hash of the number plate and state, never the plate itself, and nothing here says whose car it is.
create table public.vehicle_lookup_results (
  plate text primary key check (plate ~ '^[0-9a-f]{64}$'),
  found jsonb not null check (jsonb_typeof(found) = 'object' and octet_length(found::text) <= 4096),
  found_at timestamptz not null default clock_timestamp()
);
create index vehicle_lookup_results_found_at_idx on public.vehicle_lookup_results(found_at);

-- Only the server uses this.
alter table public.vehicle_lookup_results enable row level security;
revoke all on public.vehicle_lookup_results from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.vehicle_lookup_results to service_role;

commit;
