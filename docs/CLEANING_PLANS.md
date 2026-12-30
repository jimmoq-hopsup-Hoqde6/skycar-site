# Regular cleaning plans (D-042)

A customer has the same clean again every 2 or 4 weeks. Skycar reminds them a week before. They book and pay each visit
themselves, at the usual cleaner and time if those are free. **Nothing is ever booked or charged by itself.**

## Flow

1. `/care/plans` shows the regular cleans, how often, how it works and the pre-sale detail. The advert on the first page, in the Garage
   and on a finished repair leads there. Closing the advert hides it on that phone for 30 days.
2. The package and rhythm travel in the address through the car scan to `/care/cleaning`, where both can be changed. They are saved
   with the request (`care_cleaning_choices.every_weeks`).
3. The plan starts when the first clean is paid (`care_cleaning_plan_paid`). A clean paid as a single one can be made regular on its
   booking page.
4. The booking page of the latest clean shows the plan: next date, book, skip, change or stop. The next date is counted from the last
   paid visit, on the same weekday and clock time.
5. A week before, the ten-minute schedule sends one email (`clean_due`). It links to the plan.
6. "Book my next clean" sends a new request with the last visit's car, details, package and size, then opens it with prices and times
   ready. The usual cleaner comes first and the usual time is picked already. Asking twice opens the same request.
7. Once that visit is paid, it becomes the latest one and the plan moves on.

An ignored plan goes quiet: no second email for the same visit, no request, no charge.

## Without an account

The phone that booked can open its booking for 100 days instead of 30 when it is part of a plan, so it still works when the next clean is
due. On another phone the customer signs in with the email they booked with (docs/GUEST_GARAGE.md).

## Where things are

- Packages, rhythms and reading a plan: `src/domain/care/cleaning.mjs`
- Server: `src/server/care/cleaning-plans.ts`, `cleaning-plan-key.mjs`, `cleaning-reminders.mjs`. Route: `/api/v1/care/journey/[id]/cleaning-plan`
- Page: `src/features/care/journey/cleaning-plan.tsx`. Advert: `src/features/care/cleaning-advert.tsx`

## Switching it on

1. Run `20270206090000_care_cleaning_plans.sql` **before** the website that uses it: the two new packages are on every technician's price
   list as soon as the website is updated. It replaces `care_technician_cleaning_prices` (21 prices instead of 15) and widens two package
   checks. The website already in use keeps working after it.
2. Cleaning prices must be on (docs/CLEANING_PRICES.md). Set `FEATURE_CLEANING_PLANS=true` and redeploy.
3. Have cleaners add prices for "Basic interior" and "Pre-sale detail".

Switching it off hides plans and stops the emails. Plans are kept, and booked cleans carry on.
