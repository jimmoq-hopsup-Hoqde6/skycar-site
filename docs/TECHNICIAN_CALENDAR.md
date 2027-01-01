# Technician calendar

At `/technician/calendar` a technician sees their week: what it pays, every booked job, and what is free or blocked. This is
what Skycar goes by for bookings. Usual hours are set once at `/technician/availability`. On phones, the bar at the bottom of
every technician page opens Jobs, Calendar, Pay and Profile.

## What a technician can do

- See the week's pay, then each job with its time, kind of work, car, suburb and pay. A tap opens the job. Swipe, or use the
  arrows, for other weeks. In this week, today comes first and earlier days open with a tap.
- **Block day**: one tap. **Open again** undoes it, also for a single day in the middle of a holiday.
- Tap a free time to block part of it, or **Block several days** together.
- See bookings that still need a time, and how many customers are waiting for a price.
- Set usual hours for each day of the week. "Use weekdays, 8 am to 4 pm" fills them in with one tap.

## What the pay shows (D-050)

The amount is what the technician receives for the job, never an estimate or a forecast:

- their own price, plus GST if they told Skycar they charge it, plus extra work the customer has paid for. Skycar's 15% fee
  is added to the customer's price, so nothing comes off for it;
- with the warranty reserve on and agreed to (D-025), less what is or can be kept, so it is never more than what arrives;
- the week adds up confirmed and finished jobs only. What a customer hasn't paid yet is counted and named. Offers, bookings
  still to be confirmed and refunded jobs aren't counted. Fix visits are free, so they show no pay.

Blocks sit on top of the usual hours, so changing those hours later never loses a block. All times are Adelaide time.

## What a block changes

| | |
| --- | --- |
| New jobs | Not sent if nothing is open in the next two weeks. Waiting jobs are tried again every half hour, so opening time brings them in. |
| Quoting | A time over a block is refused. |
| A quote already sent | The customer can't choose that time any more. The technician is told. |
| "Next available" on their profile | Skips blocked time and booked fix visits. |
| A booked job | Nothing. The booking stands, and the calendar says so. |

## API

`GET /api/v1/technician/calendar?week=2027-02-01` returns the Monday to Sunday with that day in it (today's without one): for each
day `works`, `open`, `blocks` and `jobs`, with Adelaide `HH:MM` times and `24:00` for midnight at the end of the day. Never the
customer's name, phone or address. The suburb comes with a confirmed booking; before that it is the postcode.

`POST` to the same address, with `X-Skycar-Account` and a same-origin `Origin`, answers with the updated week:

- `{"action":"block","id":"<new uuid>","from":"2027-02-01","to":"2027-02-05","starts":null,"ends":null}` for whole days,
  or one day with `"starts":"10:00","ends":"12:00"`. Repeating an id is safe.
- `{"action":"open","id":"<block>","date":null}` removes a block. A `date` opens only that day of it.

Limits: from today up to 18 months ahead, one year per block, 300 upcoming blocks.

## For other features

- `care_technician_week_jobs(expert)`: everything with a time that belongs in the calendar. Add new kinds of appointments here.
  It reads the times offered with the 24-hour service (`care_quote_times`) once that table exists.
- `care_technician_job_pay(expert, journeys, reserve)`: what each job pays. Change it together with the payout rules.
- `care_technician_calendar(actor, days)`: the older day list, still used to suggest times in the chat.
- `care_technician_open_gaps(expert, from, to)`: open hours with blocked time taken out. Bookings are not taken out.
- `care_technician_availability_check(expert, starts, ends)`: `AVAILABLE`, `SLOT_UNAVAILABLE` or `AVAILABILITY_REQUIRED`.
- `care_technician_next_available(expert)`: first day with two free hours, bookings taken out.

## Google Calendar (optional, off)

A technician can connect their own Google Calendar on the usual hours page.

- **Busy there, blocked here.** Skycar reads their main calendar's busy times for the next 60 days, about every 10 minutes
  and on **Check now**. A new Google event can take that long to block a booking. All-day events only count if they are
  set to "Busy" in Google. Their other Google calendars aren't read.
- **Skycar jobs, there too.** Confirmed bookings and fix visits go into a separate "Skycar jobs" calendar that Skycar makes
  in their account. They move or disappear with the booking. Each shows the kind of job, time, postcode and a link, never the
  customer's name, phone, address or photos.
- **If Google can't be read**, the last known busy times stay. If permission has ended, the page asks them to reconnect.
- **Disconnect** deletes the busy times and Google's key here, and cancels the key with Google.

It asks for the two smallest permissions that do this: `calendar.freebusy` (busy times, never event details) and
`calendar.app.created` (only the calendar Skycar makes). Google's key is encrypted before it is saved.

### Settings

`GOOGLE_CALENDAR`: blank is off. `practice` uses made-up busy times and contacts nobody; it never works in production. `on`
also needs `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_TOKEN_KEY` (`openssl rand -base64 32`; changing it means
every technician has to reconnect). It uses the scheduled call in `vercel.json`, so `CRON_SECRET` must be set.

### What Google requires (checked 23 December 2026)

The owner does these in Google Cloud, with the Google account that should own the app:

1. Create a project, turn on the Google Calendar API, and fill in the app's name, support email and logo.
2. Create an OAuth client of type "Web application" with the redirect address
   `<SKYCAR_APP_ORIGIN>/api/v1/technician/google-calendar/callback`.
3. While the app is in "Testing", up to 100 people listed by name can connect, and each has to reconnect every 7 days.
4. For everyone else, publish the app. Google checks the brand: a public home page and `/privacy` on a domain the owner has
   verified in Google Search Console.
5. If Google's console lists either permission as "sensitive", it also needs a written reason and a short unlisted YouTube
   video of the connection. Google says up to 10 days; allow longer. Its public documents don't say which group these two
   are in, so check the console's Data Access page. Neither gives access to event details, email or files.

Sources: [app audience](https://support.google.com/cloud/answer/15549945),
[verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification),
[permissions](https://developers.google.com/workspace/calendar/api/auth).

## Running it

Applied by `20270107090000_care_technician_blocked_times.sql`, `20270107100000_care_google_calendar.sql` and
`20270214090000_care_technician_week.sql`, before the new screens go live. Blocking time needs no settings. Until the scripts are applied the calendar shows an error, and usual
hours work as before.
