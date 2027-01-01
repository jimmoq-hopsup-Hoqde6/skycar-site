# The technician's job inbox

`/technician/jobs` sorts jobs by what the technician has to do next. Every job is in one place only.

1. **Needs you**: the job they are on their way to or at ([TECHNICIAN_TRIPS.md](TECHNICIAN_TRIPS.md)), agree on a time, finish work that has started, offer a time for a reported problem, a booked time that has passed.
2. **Waiting for your price**: the quick quotes ([QUICK_QUOTES.md](QUICK_QUOTES.md)), 24-hour jobs first, then the longest wait.
3. **Booked jobs**: by day, soonest first, with booked return visits. Today's first paid one says to tap "I'm on my way".
4. **Waiting for the customer**: sign-off, an offered time, a cancellation, and below it the prices already sent.

Finished jobs, goals and everything else about the technician are on the Profile page ([TECHNICIAN_PROFILE.md](TECHNICIAN_PROFILE.md)). The
inbox only adds one line when something stops new jobs.

The line at the top counts each group and jumps to it. "Finished" opens the Profile page.

Colours are light and always come with words: a gold frame for a 24-hour job (until work starts or the 24 hours are over), a green tick for
"Confirmed and paid", amber for something to take care of (also "Not paid yet"), red for a problem, blue for work under way.

**A green tick means paid.** A time held for an hour (D-056) is booked in the database before it is paid, so the server asks the same rule as
starting the work. If that can't be read, the job only says "Booked".

The rules are in `src/domain/technician/job-board.mjs`. `GET /api/v1/technician/jobs` sends `marks` for the technician's chosen jobs only
(`src/server/technician/job-marks.ts`): someone who is only asked for a price never learns whether a customer paid.
