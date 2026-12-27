# Preferred technician membership

Members' quotes are shown to the customer first, up to three, lowest price first
([JOB_DISPATCH.md](JOB_DISPATCH.md)). Membership never changes who is sent a job.

## Membership checkout

Skycar will sell customer and technician memberships on its website through Stripe. This decision covers membership purchases. Customers can still book and pay for individual physical repairs in the app.

For the Australian iPhone release, customer plans covering physical car care can be recognised when the member signs in. Preferred Technician currently buys priority placement. The proposed web-only version would apply paid ordering on the website and use ordinary quote ordering on iPhone. Confirm the iPhone treatment during App Review before offering paid placement there. [Apple App Review Guidelines, sections 3.1.3(e) and 3.1.3(g)](https://developer.apple.com/app-store/review/guidelines/#other-purchase-methods)

## How it works

1. A technician asks to join at `/technician/membership`, where they also see what Skycar has brought them.
2. Staff approve or decline at `/operations/technicians`. Staff can also make someone a member without a request.
3. The first six months are free, counted from the day they first join. Leaving and coming back doesn't restart them.
4. In the free months, the technician can choose to keep it for $99 a month. If they don't, it ends by itself. Their
   job inbox reminds them for the last 30 days.
5. They can change that choice or leave at any time. Coming back after the free months means agreeing to the price.

## What technicians see

Jobs sent, quoted and won, and what the won jobs are worth at their own price before GST: in total, and from jobs that
came in since they joined. A job counts as won once the booking is confirmed. Cancelled and refunded jobs don't count.

## Payments are not built

Nothing charges a technician. Someone who agreed to the price stays a member after the free months, and the staff page
says they aren't being charged. Needed before the first free months end:

- the owner's approval to take these payments, and whether $99 includes GST
- a way to pay each month, and what happens when a payment fails
- an email before the free months end (today the reminder is only in the app)

## Running it

Applied by `20261225100000_care_memberships.sql`. It needs no settings. Technicians who were switched on by hand become
members, and their six months start when it is applied. Run it just before the release: until the new version is live,
customers see one plain list of quotes, and the old membership button on the operations page fails.

The price is `care_membership_price_cents()`. A technician keeps the price they agreed to.
