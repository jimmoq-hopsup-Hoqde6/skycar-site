# Sending jobs to technicians

When a customer sends a request, Skycar asks up to four available technicians to quote. Staff no longer
invite them one at a time, but still can.

## Who is asked

A technician is asked only if all of these are true:

- they do that service, in that postcode
- their insurance is current and their login is linked and active
- they have published open hours in the next two weeks
- they haven't already been asked for this job

If more than four fit, the order is: open when the customer asked for, then fewest jobs waiting, then
longest since their last new job.

## What happens next

- Each technician gets one email with a link to the job (see [NOTIFICATIONS.md](NOTIFICATIONS.md)), and
  the job shows in their list either way.
- If declines leave fewer than three technicians, the next available ones are asked, back up to four.
- A technician who hasn't replied within a day no longer counts towards the three, so the next one is asked.
  They can still quote late.
- If fewer than three are available, the job stays in line and Skycar tries again every half hour for two
  weeks. The staff page says so on the job.
- A new postcode sends the job to technicians who cover it.
- It stops once the customer picks a quote or cancels.
- A signed-in customer must save a name and phone number before booking.

## Running it

Applied by `20261224100000_care_job_dispatch.sql`. Requests made before it are never sent out.

Waiting jobs are tried again whenever another job is sent, declined or updated. For a quiet site, also call
`GET /api/internal/notifications/dispatch` on a schedule (header `Authorization: Bearer $CRON_SECRET`).
It works even while email is off.

`select status, count(*) from care_job_dispatches group by status;` shows what is waiting.
