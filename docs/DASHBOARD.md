# Staff dashboard

`/operations/dashboard` shows Skycar's bookings, money, technicians and complaints on one page made for a phone. Only
accounts with the `admin` role can open it; the database checks that on every read. It never changes anything.

Periods are the last 7 days, this month, last month and all time, in Adelaide time.

## What each money figure means

| Figure | Counts |
| --- | --- |
| Customers paid | Card payments received in the period, including GST, before refunds. Credit Skycar covers isn't card money, so it isn't counted. |
| Refunded | Money sent back in the period, including part refunds made in Stripe. |
| Paid to technicians | Payouts sent in the period. |
| Skycar keeps | For the jobs in "Paid to technicians": what the customer paid, less refunds, less the payout. It includes GST Skycar owes. |
| GST to set aside | One eleventh of what those customers paid after refunds, less the GST that registered technicians charged. An estimate for the accountant to check. |
| Held right now | Paid by customers, technician not paid yet. It includes refunds in progress and doesn't depend on the period. |

"Skycar keeps" is dated by the payout, so it doesn't equal "Customers paid" less the other figures. It can go below zero.
Stripe's card fees aren't recorded in the app, so nothing here takes them off.

## Other figures

- **Needs you now** counts what is waiting on staff today, whichever period is chosen.
- **Bookings** count each job once, on the day it was first confirmed, finished or cancelled. "Cancelled" includes requests
  that never became a booking.
- **Top technicians** are the five with the most finished jobs in the period, then the best rating. Refunded jobs don't count.
- **Complaints** are problems customers reported with finished work. The ten most urgent open ones are listed.
- The page says "Practice payments only" unless the site uses live Stripe keys.

## Running it

Needs `20270111090000_care_owner_dashboard.sql`, which adds one read-only function, and `FEATURE_CARE=true`. Without the
script, the page says it can't be loaded and everything else works as before.

A new kind of payment, such as extra work paid separately or gift voucher sales, has to be added to that function, or the money
figures will miss it.
