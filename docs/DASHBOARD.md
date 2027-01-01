# Staff dashboard

`/operations/dashboard` shows Skycar's bookings, money, technicians and complaints on one page made for a phone. Only
accounts with the `admin` role can open it; the database checks that on every read. It never changes anything.

Periods are the last 7 days, this month, last month and all time, in Adelaide time.

## What each money figure means

| Figure | Counts |
| --- | --- |
| Customers paid | Card and Zip payments received in the period for jobs, extra work and gift vouchers, including GST, before refunds. Using a voucher isn't counted again, and a referral discount isn't money received. |
| Refunded | Money sent back in the period, including part refunds made in Stripe. The day of a part refund on extra work isn't saved, so it counts on the day that work was paid for. |
| Paid to technicians | Payouts sent in the period, for jobs and extra work. |
| Skycar keeps | For the work in "Paid to technicians": what the customer paid by card and voucher, less refunds, less the payout. A referral discount lowers it, because Skycar covers that. It includes GST Skycar owes. |
| GST to set aside | One eleventh of what those customers paid after refunds, less the GST that registered technicians charged. An estimate for the accountant to check. |
| Held right now | Paid by customers, technician not paid yet. It includes refunds in progress and doesn't depend on the period. |
| Technicians' warranty reserves | What is kept from technicians' payouts now (D-025). It is still owed to them, so "Paid to technicians" includes it and "Skycar keeps" doesn't. It doesn't depend on the period. |
| Paid over time with Zip | Bookings paid with Zip in the period (D-049), already inside "Customers paid", and the fees taken for them. "Skycar keeps" doesn't take those fees off. |
| Gift vouchers not used yet | What is left on vouchers that still work. Skycar owes that work, so it isn't Skycar's yet. It doesn't depend on the period. |

"Skycar keeps" is dated by the payout, so it doesn't equal "Customers paid" less the other figures. It can go below zero.
Stripe's card fees aren't recorded in the app, so nothing here takes them off. Zip's fees are recorded and shown apart.

## Other figures

- **Needs you now** counts what is waiting on staff today, whichever period is chosen.
- **Bookings** count each job once, on the day it was first confirmed, finished or cancelled. "Cancelled" includes requests
  that never became a booking.
- **Top technicians** are the five with the most finished jobs in the period, then the best rating. Refunded jobs don't count.
- **Complaints** are problems customers reported with finished work. The ten most urgent open ones are listed.
- The page says "Practice payments only" unless the site uses live Stripe keys.

## Running it

Needs `20270111090000_care_owner_dashboard.sql`, `20270112090000_care_dashboard_vouchers_extras.sql`, which replaces the first
one's only function, `20270120090000_care_technician_reserve.sql`, `20270216090000_care_pay_later.sql`, and `FEATURE_CARE=true`. Run each script before its release
goes live: without the last three, the page says it can't be loaded.

A new kind of payment, such as a membership fee, has to be added to that function, or the money figures will miss it.
