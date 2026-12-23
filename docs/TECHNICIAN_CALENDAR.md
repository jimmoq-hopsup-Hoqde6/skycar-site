# Technician calendar

At `/technician/availability` a technician sets their usual hours once, then blocks whatever they can't work:
their own jobs, holidays, appointments. This is what Skycar goes by for bookings.

## What a technician can do

- Set usual hours for each day of the week. "Use weekdays, 8 am to 4 pm" fills them in with one tap.
- **Block day**: one tap. **Open again** undoes it, also for a single day in the middle of a holiday.
- **Block a time** on one day, or **Block several days** together.
- See their Skycar jobs, fix visits and the times they have offered customers, next to what is still open.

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

`GET /api/v1/technician/calendar?days=14` (14, 28, 56 or 91) lists each day from today: `works`, `open`, `blocks` and
`jobs`, with Adelaide `HH:MM` times and `24:00` for midnight at the end of the day. No customer details are included.

`POST` to the same address, with `X-Skycar-Account` and a same-origin `Origin`, answers with the updated calendar:

- `{"action":"block","id":"<new uuid>","from":"2027-02-01","to":"2027-02-05","starts":null,"ends":null}` for whole days,
  or one day with `"starts":"10:00","ends":"12:00"`. Repeating an id is safe.
- `{"action":"open","id":"<block>","date":null}` removes a block. A `date` opens only that day of it.

Limits: from today up to 18 months ahead, one year per block, 300 upcoming blocks.

## For other features

- `care_technician_open_gaps(expert, from, to)`: open hours with blocked time taken out. Bookings are not taken out.
- `care_technician_availability_check(expert, starts, ends)`: `AVAILABLE`, `SLOT_UNAVAILABLE` or `AVAILABILITY_REQUIRED`.
- `care_technician_next_available(expert)`: first day with two free hours, bookings taken out.

## Google Calendar (optional, off)

A technician can connect their own Google Calendar on the same page.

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

Applied by `20270107090000_care_technician_blocked_times.sql` and `20270107100000_care_google_calendar.sql`, before the new
screens go live. Blocking time needs no settings. Until the scripts are applied the calendar shows an error, and usual
hours work as before.
