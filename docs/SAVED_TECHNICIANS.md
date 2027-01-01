# Rating and keeping a technician

## When the job is done

The rating comes up at the top of the customer's booking as soon as all of these are true:

- the technician has finished the job
- the job is finished: by the customer, or by itself at the end of the day (D-020)
- the payment is held by Skycar (customers pay after the booking is confirmed, before work starts)

It hides while a reported problem or a refund is open. A rating already given stays. Each rating, and each finished
job, counts on the technician's profile straight away.

Once they have rated, everyone is also asked for a Google review of Skycar ([GOOGLE_REVIEWS.md](GOOGLE_REVIEWS.md)).

## Keeping a technician

On the same screen the customer can choose "Keep this technician for your next service". Their list is at
`/care/technicians`, where they can also remove someone.

- Signed in: the list belongs to the account.
- No account: the list belongs to that browser, through a private cookie. The database stores only a hash of it.

This has nothing to do with "Preferred technicians", which is the paid membership.

## Asking them first

When booking again, a customer with saved technicians is asked "Who should we ask?". "All matching technicians" is
selected unless they change it.

If they choose a saved technician who can take the job (the rules in [JOB_DISPATCH.md](JOB_DISPATCH.md)), only that
technician is asked. The job goes to every other matching technician when:

- they decline, or 2 hours pass (counted from 8 am to 6 pm) without a quote
- their quote expires or is withdrawn after that time
- the customer presses "Ask other technicians too", which they can do at any time
- the customer moves the job to a postcode they don't cover

If the saved technician can't take the job at all, it goes to everyone straight away and the booking says so.

## Running it

Apply `20261230090000_care_saved_technicians.sql` before deploying the screens. The 2 hours is set by
`care_saved_technician_time` ([WAITING.md](WAITING.md)), which replaces the 24 hours in `care_dispatch_job`. The scheduled call that retries waiting jobs also ends a saved technician's turn, so it needs
`CRON_SECRET` as before.
