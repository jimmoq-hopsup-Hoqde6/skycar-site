# Technician membership

Every technician starts with a 6-month trial. After that they need the membership, $99 a month, to be sent new jobs (D-044).
**The rule is off until technicians can pay in the app**, which isn't built. While it is off everyone is sent jobs.

## How it works once it is on

1. The trial runs for six months from the day the technician was approved. Free months promised under the old membership still
   count, and everyone gets at least 30 days from the day the rule is switched on.
2. During the trial they can choose to stay. Their job inbox warns them for the last 60 days.
3. Without that, new jobs stop when the trial ends, by every route: automatic, asked first by a customer, cleaning prices and
   staff sending a job by hand. Jobs they already have carry on: they can finish them and are paid.
4. They can stop at any time, and new jobs stop that day. They can join again at any time.

Membership has nothing to do with the order customers see quotes in: see [JOB_DISPATCH.md](JOB_DISPATCH.md).

## What technicians see

- `/technician/apply` tells them the rule and the price before they join.
- `/technician/membership` leads with "You focus on the job. We take care of the rest.", what Skycar does for them, what it has
  brought them, then their trial. When jobs have stopped, that comes first.
- Call it a "6-month trial", never "free for 6 months" (the owner's choice), and still say there is nothing to pay during it.
- Results count jobs sent, quoted and won, and what won jobs are worth at their own price before GST. A job is won once the
  booking is confirmed. Cancelled and refunded jobs don't count.

- Skycar's rules for technicians, on payments and behaviour, have their own page: see [TECHNICIAN_RULES.md](TECHNICIAN_RULES.md).
- Both pages say that every payment for a Skycar job goes through Skycar, and what happens otherwise (D-058). Nothing in the app
  detects, pauses or blocks by itself: staff decide.

Staff see everyone's trial at `/operations/technicians`.

## Before switching it on

- the owner's approval to take these payments, and whether $99 includes GST
- a way to pay each month, what happens when a payment fails, and the fee in the dashboard figures ([DASHBOARD.md](DASHBOARD.md))
- an email before the trial ends (today the warning is only in the app)
- the membership rule and the payment rule in the technician contract, checked by the lawyer ([CONTRACTORS.md](CONTRACTORS.md))

Then run `update public.care_membership_rule set required_from = now();`. Set it to `null` to switch it off again.

## Database

`20270210090000_care_job_membership.sql`. Run it before the release: without it the membership page can't load. It replaces
`care_expert_can_be_asked`. A technician keeps the price they agreed to; the price for new ones is `care_membership_price_cents()`
and `MEMBERSHIP_PRICE_CENTS`. The tables and functions of the earlier membership (`20261225100000_care_memberships.sql`), which
put members' quotes first, are no longer used by the app, except for free months already promised.
