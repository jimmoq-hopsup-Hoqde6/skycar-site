# Customer email updates

Skycar emails the customer when their quote is ready, their booking is confirmed, the job is done,
or the booking is cancelled. Technicians get one when they are asked to quote a job
([JOB_DISPATCH.md](JOB_DISPATCH.md)). Off until switched on.

## How it works

1. A journey event is saved (`care_journey_events`).
2. A trigger queues one row in `care_journey_notifications`: no address or message text stored.
3. Straight after the request that caused it, the server sends due emails through Resend.
4. Failures retry after 1, 4, 9 and 16 minutes, then stop. Anything left behind is picked up by the
   retry route `GET /api/internal/notifications/dispatch` (header `Authorization: Bearer $CRON_SECRET`).

## Switching it on

1. Create a Resend account, add the domain `skycar.au`, and add the DNS records Resend shows at the
   domain provider. Wait until Resend says the domain is verified.
2. Create a Resend API key with "Sending access" only.
3. In the hosting settings (never in chat or GitHub), set:

| Variable | Value |
|---|---|
| `NOTIFICATIONS_EMAIL` | `on` |
| `RESEND_API_KEY` | the key from step 2 |
| `SKYCAR_PUBLIC_URL` | the site address, e.g. `https://skycar.au` |
| `NOTIFICATIONS_FROM` | optional, default `Skycar <info@skycar.au>` |
| `NOTIFICATIONS_REPLY_TO` | optional, default `info@skycar.au` |
| `CRON_SECRET` | optional, 32+ random characters, only for the retry route |

4. Apply migrations `20261207090000_care_journey_email_outbox.sql` and `20261224100000_care_job_dispatch.sql` to the database first.

To switch off, set `NOTIFICATIONS_EMAIL` to anything other than `on`. Queued rows wait and send
when it is switched back on.

## Checking

`select kind, status, attempts, last_error, created_at from care_journey_notifications order by id desc limit 20;`
