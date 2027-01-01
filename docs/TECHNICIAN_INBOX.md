# The technician's job inbox

`/technician/jobs` sorts jobs by what the technician has to do next. Every job is in one place only (D-068).

1. **This week**: what this week's jobs pay, the same sum as the calendar's. It opens the Pay page ([TECHNICIAN_PAY.md](TECHNICIAN_PAY.md)).
2. **Your next job**: the job they are working on or driving to, or else the first one booked. Today's first paid one has "I'm on my way"
   right there ([TECHNICIAN_TRIPS.md](TECHNICIAN_TRIPS.md)); after the tap the job's own page opens.
3. **Needs your answer**: 24-hour requests, then agreed work (a time to agree on, a reported problem, a booked time that has passed), then the
   other requests, longest wait first ([QUICK_QUOTES.md](QUICK_QUOTES.md)).
4. **Later today** and the following days: other booked jobs and return visits, soonest first.
5. **Waiting for the customer**: sign-off, an offered time, a cancellation, and the prices already sent.

Finished jobs, goals and everything else about the technician are on the Profile page ([TECHNICIAN_PROFILE.md](TECHNICIAN_PROFILE.md)). The
inbox only adds one line when something stops new jobs. On a phone the bar at the bottom is the only menu: Jobs, Calendar, Pay, Profile.

Colours are light and always come with words: a gold frame for a 24-hour job (until work starts or the 24 hours are over), a green tick for
"Confirmed and paid", amber for something to take care of (also "Not paid yet"), red for a problem, blue for work under way.

**A green tick means paid.** A time held for an hour (D-056) is booked in the database before it is paid, so the server asks the same rule as
starting the work. If that can't be read, the job only says "Booked".

The rules are in `src/domain/technician/job-board.mjs`. `GET /api/v1/technician/jobs` sends `marks` for the technician's chosen jobs only
(`src/server/technician/job-marks.ts`): someone who is only asked for a price never learns whether a customer paid.
