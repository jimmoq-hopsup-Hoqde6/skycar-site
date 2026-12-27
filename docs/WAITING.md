# Waiting for a quote or a confirmation

A customer who has asked for something always sees what is happening now and when to expect the next step (D-030).

## What the customer sees

| When | Screen |
| --- | --- |
| The job is going out | "Connecting you to available technicians", with their own photo |
| It has gone out | "Sent to 4 technicians near you", and the time to expect the first quote by |
| A quote arrives | It appears by itself, with "1 of 4 technicians has sent a quote" |
| No technician is free | It says so straight away, and that Skycar keeps checking |
| The time has passed | "This is taking longer than it should", and whether staff have been told |
| They have chosen a technician | The panel to agree on a day and time, and when to expect the technician's answer |

The page checks for news every 15 seconds while it is open. The number is technicians who can still answer, so it drops when one
declines. Nothing on the screen is made up: "staff have been told" shows only after the email to staff was sent, and "we'll email
you" only while email is on.

## The times

They count from 8 am to 6 pm, Adelaide time, every day. A request at 5:30 pm is due at 8:30 the next morning.

| Wait | Time | Halfway |
| --- | --- | --- |
| First quote | 1 hour | Technicians who haven't answered get one reminder |
| A saved technician asked first | 2 hours, then everyone is asked and the hour starts | They get one reminder |
| The technician's answer about the time | 1 hour, from the choice or the customer's last suggestion. It stops when the technician suggests one | |
| Skycar confirming a quote that already has a time (staff quotes) | 1 hour | |

When a wait is over its time, staff get an email. Then the customer gets one that says staff are on it. With no technician at all,
that happens at the next check in the daytime. To change the times, replace `care_daytime_add` (the hours), `care_start_quote_wait`,
`care_start_booking_wait` and `care_saved_technician_time`.

## Emails

`request_sent` goes out as soon as the job does: the customer can close the page. It is left out when cleaning prices are ready at once. `quote_ready` is unchanged. `quote_late` and
`booking_late` are described above. `quote_reminder` goes to technicians.

## Running it

- Apply `20270128090000_care_waits.sql` before deploying. Requests sent before it show the screen without a time.
- Reminders and follow-ups run from the scheduled call every 10 minutes (`CRON_SECRET`). They need `NOTIFICATIONS_EMAIL=on`, and
  the staff ones `NOTIFICATIONS_STAFF_EMAIL`. Without them the screen still works, but nobody is told that a wait is late.
- `select kind, due_at, reminded_at, chased_at from care_waits order by started_at desc limit 20;` shows recent waits.
