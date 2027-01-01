# The technician's Pay page

`/technician/payouts`, called **Pay** in the menu, shows money first and set-up last (D-068).

- **On its way to you**: what Skycar holds for this technician. Only jobs the customer has paid count.
- **Coming up**: each job that money comes from. A booking that isn't paid yet is listed with its amount and "Not paid by the customer yet",
  and never counted.
- **Sent to you**: the latest 50 jobs whose money has left.
- **Bank account and GST**: the Stripe set-up. It comes first until it's finished, and is folded away afterwards.

`GET /api/v1/technician/pay` answers
`{"gst":true,"ready":true,"reserve_percent":null,"jobs":[{"id":"…","kind":"booked","vehicle":"…","place":"…","starts_at":"…","pay_cents":95000,"paid":"held"}]}`.
`kind` is `booked`, `started` or `done`; `paid` is `waiting`, `held` or `sent`. The amounts come from the functions the calendar uses
(`20270214090000`), so both pages always agree. There is no database script.

It never sends a customer's name, phone number or street. The suburb is there until the job is finished (D-063).

When the amounts can't be read, the Pay page says so with "Try again", and the Jobs page leaves them out.
