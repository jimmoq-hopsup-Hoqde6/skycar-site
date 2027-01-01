# Cleaning price lists (D-027)

Technicians set a price for each cleaning or detailing service and car size. Customers compare them, pick a free time and are
booked at once. Repairs, and cleaning jobs nobody has priced, are still quoted.

## Flow

1. **Technician:** *My work → Set my prices* (`/technician/prices`). An empty box means "not offered". Only technicians staff
   approved for cleaning see it. Customers only see prices from technicians who ticked "Car cleaning" in their job filters; if it
   isn't ticked, the page says so and can tick it.
2. **Customer:** car scan → `/care/cleaning` (area, car size, every service with what's included and prices) → contact details →
   booking page. A signed-in customer using a Garage car chooses the service on the booking page instead.
3. The job goes out as usual (`care_dispatch_job`). `care_cleaning_refresh` then adds a normal quote for every technician who was
   asked and has a price, at their next free time. It runs again whenever the customer opens the page, so times stay right.
   Those technicians get no "please quote" email.
4. `care_cleaning_book` books a free time: the customer's choice goes through `care_journey_command`, then the same checks and
   locks as a staff confirmation. "Booking confirmed" and the technician's "new booking" emails go out once it is paid.
5. The ten-minute schedule closes the Stripe checkout of a booking unpaid for an hour, then `care_cleaning_release` frees the
   time. If Stripe says it was paid after all, the payment is recorded and the booking stays.

A saved technician who was asked first still has the job to themselves until the customer asks everyone.

## Where things are

- Services (seven since D-042), sizes and limits: `src/domain/care/cleaning.mjs`. The ids are also in the database checks.
- Server: `src/server/care/cleaning.ts`. Technicians' own prices never reach a customer's browser, only totals.
- Database: `20270121090000_care_cleaning_prices.sql`. It replaces `care_claim_journey_notifications` only.

## Switching it on

1. Run the database script. 2. Make sure `CRON_SECRET` is set. 3. Set `FEATURE_CLEANING_PRICES=true` and redeploy.
4. Have at least one cleaner set prices and publish their hours.

Switching it off hides the prices. Bookings already made carry on, and unpaid ones are still let go.
