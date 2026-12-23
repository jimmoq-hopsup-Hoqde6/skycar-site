begin;

-- #203: the preliminary AI estimate that goes with a guest request. Figures are the technician's
-- price before GST and before Skycar's fee. No photos or customer details are copied here.
create table public.care_request_estimates (
  request_id uuid primary key references public.care_guest_requests(id) on delete cascade,
  areas jsonb not null check (jsonb_typeof(areas) = 'array' and jsonb_array_length(areas) between 1 and 12),
  estimate jsonb not null check (jsonb_typeof(estimate) = 'object' and estimate ->> 'basis' = 'technician'),
  created_at timestamptz not null default clock_timestamp()
);

-- What the technician did with it. The quote itself stays in care_reviewed_quotes and is never changed here.
create table public.care_quote_estimate_decisions (
  quote_id uuid primary key references public.care_reviewed_quotes(id) on delete cascade,
  decision text not null check (decision in ('confirmed', 'changed')),
  reason text check (length(reason) between 5 and 500),
  created_at timestamptz not null default clock_timestamp(),
  check (decision = 'confirmed' or reason is not null)
);

-- Only the server reads or writes these, after it has checked who is asking.
alter table public.care_request_estimates enable row level security;
alter table public.care_quote_estimate_decisions enable row level security;
revoke all on public.care_request_estimates, public.care_quote_estimate_decisions from public, anon, authenticated, service_role;
grant select, insert on public.care_request_estimates, public.care_quote_estimate_decisions to service_role;

commit;
