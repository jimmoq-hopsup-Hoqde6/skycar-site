# When do you need it?

The request form asks it once, in the step with the car and the damage (D-047).

| Choice | What it means |
| --- | --- |
| Within 24 hours, +$88 | The work starts within 24 hours of sending. Only while `RUSH_SERVICE` is on, and not for cleaning. |
| In the next 7 or 14 days | Technicians see the last day, and the day the customer likes best if they picked one. |
| I'm flexible | As before. A preferred day is possible. |

It is kept in `care_request_days`, beside the request.

## Times with a price

1. The technician's card shows up to three free times that fit: on the preferred day or as close to it as possible, before the last day
   or the 24 hours, long enough for the job, and not booked or blocked. They are spread over the day, from 8 am to 6 pm (D-057), also when
   the technician's hours are longer. They are already ticked, so approving the price stays one tap.
   The technician can untick them or add another, also an earlier or later one. Offering none never blocks a price.
2. The customer sees the times on the price and taps one, adds the address, and the booking is confirmed. Paying is next. Nobody has to
   answer, and staff get no "booking to confirm" email. The technician gets the usual "time agreed" email.
3. "None of these suit me" chooses the technician without a time. Both then agree as in [QUICK_QUOTES.md](QUICK_QUOTES.md).

A time is not held while it is only offered: the first customer to tap it gets it (`care_choose_quote_time`, under the lock every booking
takes). For everyone else it disappears, and a tap that comes too late books nothing. Blocking a day removes its times as well.

## The 24-hour service

- **Price**: $80 for the technician before GST, $88 for the customer. It is added on top of every technician's price, without the service fee.
  It is part of the quote's total (`rush_cents`, `rush_gst_cents`), the payment, the payout and the invoice. The card fee stays with Skycar.
- **24 hours** run from when the customer sends the request until the technician starts the work. There is no grace time.
- **Who sees it first**: top technicians nearby, for an hour. Then everyone. Everyone at once if none is nearby or all of them declined.
  A technician the customer saved and asked first keeps their turn, for the same hour.
- **Top technician**: 50 finished jobs, an average of at least 4.8 and at least 5 ratings. Customers see it on the price, technicians see how far they are.
- **The extra comes off** when the 24 hours are over, when the customer picks a later time, or when the customer takes it off (only before
  a time is agreed). The job goes on at the normal price.
- **Already paid**: $88 goes back to the card by itself, once (`care_rush_refunds`, every ten minutes). The invoice waits for it, and the
  technician isn't paid the extra. If it can't go back to the card, staff get the email "24-hour extra to refund".

Amounts, hours and the rules for top technicians are in the table `care_rush_settings`. A change counts for new requests.
For example: `update care_rush_settings set technician_cents = 10000;` makes it $100 for the technician and $110 for the customer.

## Running it

Run `20270213090000_care_rush_service.sql` before the website that uses it: quotes and checkout need it even while the 24-hour service is
off. It replaces `care_reviewed_quote_lock_pricing` and the check `care_reviewed_quotes_d011_pricing`, and changes one place each in
`care_dispatch_job` and `care_issue_invoices`.

Then `RUSH_SERVICE=practice` (Stripe test keys only) or `on`. It needs `CRON_SECRET`. The terms page shows its paragraph only while it is on.
Switching it off stops new 24-hour requests. Those already sent keep their promise.

For the quoting AI: `customer_paid_cents` in `care_quoting_lessons` includes the extra, `technician_price_cents` doesn't.
