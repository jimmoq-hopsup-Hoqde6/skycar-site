begin;

-- #172: where the AI ringed damage on a guest request's photo, for the technicians who price the job.
-- One row per stored photo slot. The photo itself stays in private storage and is never copied here.
create table public.care_request_photo_checks (
  request_id uuid not null references public.care_guest_requests(id) on delete cascade,
  slot smallint not null check (slot between 1 and 3),
  panel text not null check (length(panel) between 1 and 60),
  marks jsonb not null check (jsonb_typeof(marks) = 'array' and jsonb_array_length(marks) between 1 and 5),
  scan_version text not null check (length(scan_version) between 1 and 60),
  created_at timestamptz not null default clock_timestamp(),
  primary key (request_id, slot)
);

-- Only the server reads or writes this, after it has checked who is asking.
alter table public.care_request_photo_checks enable row level security;
revoke all on public.care_request_photo_checks from public, anon, authenticated, service_role;
grant select, insert on public.care_request_photo_checks to service_role;

commit;
