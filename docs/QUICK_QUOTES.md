# Quick quotes, and agreeing on a time

A technician answers with a price, and free times from their calendar go with it ([RUSH_SERVICE.md](RUSH_SERVICE.md), D-047). If none suits,
or none was offered, the day and time come later, with the one customer who chose them (D-034).

## The technician's list

On `/technician/jobs` ([TECHNICIAN_INBOX.md](TECHNICIAN_INBOX.md)) the customers who are waiting for a price come 24-hour jobs first, then longest wait first. Each card has the first photo, the car,
the distance, what the customer wrote and the AI estimate, and three buttons:

- **Approve $485** sends the middle of the AI estimate, with the free times shown above it. One tap.
- **Change price** has the price with $50 steps. Outside the estimate, the technician taps a reason. Own words are only needed for
  "Something else" and for a price more than 25% above the estimate. Without an AI estimate the button says "Set your price".
- **Can't do it** declines, after one question.

The list stays where it is after each answer. Prices already sent are further down and can be changed or withdrawn until the customer
chooses. The job's own page has the same buttons with all photos and the chat.

The customer reads the work from the damage they selected ("Repair: Front bumper."), or their own words when there is none. Every price
and reason is still saved for the quoting AI (`care_quote_estimate_decisions`).

## Agreeing on the day and time

When a customer chooses without tapping an offered time, both sides get the panel "Pick a day and time" ("Agree on a day and time" for the technician), right above their chat. It works with the chat off too.

The customer also sees the technician's free times, spread over the day from 8 am to 6 pm (D-057). **Tapping one books it at once, and paying is next** (D-056). It is held for an
hour. Unpaid, the time opens again and the customer keeps the technician and the price (`care_time_book`, `care_time_release`). For any
other time:

1. Either side suggests a time. The technician can use one of their own free times with one tap.
   The technician can also change how long the job takes. It starts at three hours for one damaged area, one more for each further
   area, and at most eight. Cleaning is two.
2. The other side accepts it or suggests another. Only the latest suggestion counts, and nobody can accept their own.
3. Accepting confirms the booking at once, and the customer's page asks for the payment. Staff have nothing to confirm.

The database (`care_time_offer`, `care_time_accept`) refuses a time that has passed or is more than 90 days away, that the technician's
insurance doesn't cover, or that meets another booked job or fix visit. Two customers can't get the same time. It allows times outside
the technician's usual hours, because the technician always has to say yes to the time themselves.

An open page checks every 8 seconds. With emails on, the technician hears when they are chosen, when the customer suggests a time and
when the customer accepts theirs. The customer hears when the technician suggests one, and gets the usual confirmation. Staff are told
when a technician hasn't answered within an hour in the daytime ([WAITING.md](WAITING.md)).

## API

`GET`/`POST /api/v1/care/journey/{id}/time` and `/api/v1/technician/jobs/{id}/time`. `POST` takes
`{"action":"offer","id":"<uuid>","starts_at":"…","ends_at":"…"}`, the same with `"book"` for a free time (customer only), or `{"action":"accept","id":"<uuid>"}`, and answers like `GET`:
`{"open":true,"offer":{"id":"…","by":"customer","starts_at":"…","ends_at":"…"},"minutes":180,"suggestions":[…]}`. A repeated `id` is
saved once. `open` is false once a time is agreed.

## Running it

- Apply `20270131090000_care_price_first.sql` before deploying. The app that is live now keeps working in between.
- After the first price without a time has been sent, don't go back to an older version of the app: it can't show such a quote.
- Cleaning price lists keep their own times ([CLEANING_PRICES.md](CLEANING_PRICES.md)).
