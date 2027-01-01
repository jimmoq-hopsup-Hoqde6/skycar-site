# Customer email updates

Skycar emails the customer when their quote is ready, their booking is confirmed, the job is done,
or the booking is cancelled. Technicians get one when they are asked to quote a job
([JOB_DISPATCH.md](JOB_DISPATCH.md)), when a customer reports a problem, and when a fix visit is booked. The customer also
gets one when a fix time is offered and when the fix is finished (D-016), a reminder at about 6 pm if they haven't signed
off the work yet, and one when a job finished by itself (D-020). Both get one when rain is likely
([WEATHER.md](WEATHER.md)). The customer also gets one when their request goes out, and when an answer is late, and
technicians get a reminder ([WAITING.md](WAITING.md)). Off until switched on.

## How it works

1. A journey event is saved (`care_journey_events`).
2. A trigger queues one row in `care_journey_notifications`: no address or message text stored.
3. Straight after the request that caused it, the server sends due emails through Resend.
4. Failures retry after 1, 4, 9 and 16 minutes, then stop. Anything left behind is picked up by the
   retry route `GET /api/internal/notifications/dispatch` (header `Authorization: Bearer $CRON_SECRET`).

## Gift vouchers

A paid voucher queues one email to the buyer and, if asked for, one to the person it is for ([GIFT_VOUCHERS.md](GIFT_VOUCHERS.md)).
They use the same sender, retries and retry route. Nothing is queued while emails are switched off.

## Chat messages

Someone with unread chat messages gets one email that says so, without the message ([MESSAGES.md](MESSAGES.md)). It uses the same
sender and retry route.

## Google reviews

Each customer gets one email asking for a Google review, a day after their job ended ([GOOGLE_REVIEWS.md](GOOGLE_REVIEWS.md)). It uses the same
sender and retry route, and is the only email with a link to stop it.

## Straight away

Extra work (D-018) and cancelling together (D-028) skip the queue, because the other person may be waiting at the car. Each
email is tried once and never repeated; the same news is on their page.

## Staff alerts

Staff get an email when a customer sends a request, picks a quote and time, asks to cancel, or reports a problem, and when a
refund both sides agreed to can't be sent, or a quote or confirmation is late. It holds
only the request reference and a link to `/operations/care`. It is sent straight after the customer's action and tried three
times; a failure is logged as `staff_alert_not_sent`, and the item is still in the queue.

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
| `NOTIFICATIONS_STAFF_EMAIL` | the inbox for staff alerts; blank sends none |
| `CRON_SECRET` | 32+ random characters. Vercel calls the retry route with it every 10 minutes (`vercel.json`) |

4. Apply every migration in `supabase/migrations` to the database first.

To switch off, set `NOTIFICATIONS_EMAIL` to anything other than `on`. Queued rows wait and send
when it is switched back on.

## Checking

`select kind, status, attempts, last_error, created_at from care_journey_notifications order by id desc limit 20;`
