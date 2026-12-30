# Finding the customer's car

"How can we help?" (`/care/start`) → one photo of the front of the car → "2015–2019 Mercedes-Benz GLC, white. Is this your
car?" → the damage is marked on a car of the same style in the customer's colour. Typing the plate or choosing the style by
hand always works too. Cleaning and detailing take the same front photo, for the size, then up to three photos of the inside.
The area is checked after the photos and before any price.

## Switching it on

| `VEHICLE_LOOKUP` | What happens |
| --- | --- |
| blank | Off. The app works as before. |
| `practice` | The full flow with a labelled example car. Nothing is sent. Typing `TEST123` finds a Hilux. Ignored in production. |
| `on` | Real lookups. Also needs `PLATEAPI_KEY`, `QUOTING_SERVICE_URL`, and the Anthropic key in the quoting service. |

## How a lookup works

`POST /api/v1/vehicles/identify` takes one JPEG (up to 1 MB) or `{ "plate", "state" }`.

1. The quoting service reads the plate, state, body style and colour: `POST {QUOTING_SERVICE_URL}/v1/photos/plate`.
2. PlateAPI turns the plate into a make, model and year range. When the photo doesn't show the state, SA is assumed.
3. The customer confirms, because a plate can be misread and one plate can match several cars.

There are five styles: sedan, hatchback, SUV, ute and van (cargo vans, minibuses and campervans). A Garage car can be a van once
migration `20270114090000` has run.

A quote never draws a car whose style or colour is a guess: when either is unknown (typed plate, chosen by hand, or an older Garage
car), one short step asks for it. PlateAPI also limits lookups per minute (one on the free plan). Then the customer is asked to wait a minute and try again, or carry on by hand.
A typed plate gives no colour. "Get the colour from a photo" fills it in: the same photo reader is asked with `?only=looks`, which
never looks the plate up again, and the customer can change the answer. A repair photo isn't used for this: it is taken after the car
is drawn, and a close-up of one scratched panel is a poor guide. A type or colour found or chosen in a quote is saved to the customer's
Garage car when that was missing there; one that is already saved is never changed.

If the plate can't be read or looked up, the style and colour are still used. The photo and the readable plate are never
saved or logged by the lookup. Each lookup logs `vehicle_lookup` with its real waiting times (`photo_ms`, `lookup_ms`) and whether
the answer was a saved one.

**Saved lookups.** Off until PlateAPI agrees in writing (see below); then set `VEHICLE_LOOKUP_KEEP_DAYS`, for example to `30`
(at most 90). A car PlateAPI finds is then kept for that many days in `vehicle_lookup_results` (migration `20261228100000`), so the
same plate isn't paid for again. The row holds a keyed hash of the plate and state, the makes, models, years and style: no
plate, customer, photo or colour. Old rows are ignored at once and
deleted by the ten-minute sweep, which needs `CRON_SECRET`. Blanking the setting deletes them all. A plate with no match
isn't saved. A saved answer to a typed plate doesn't count towards the daily limits; a photo always does, because reading it
costs money. If the table can't be reached, the plate is looked up as usual.

**Garage.** A signed-in customer sees their saved cars first and can pick one, which skips the photo and the lookup. Repairs
still need damage photos, and cleaning still needs photos of the inside. After a scan, "Add to your Garage for quick
checkout" saves the make, model, years, plate, style and colour (migration `20261228110000`). It is also offered after the
request is sent; a signed-out customer can sign in first when accounts are open, and the car waits in that browser tab.
Adding a car in the Garage starts with its number plate when the lookup is on, and an empty Garage asks for it straight away. The
customer confirms the car and picks its colour, and its type when the lookup doesn't know it. "Type the details instead" is always there. A plate that is already in the Garage
isn't looked up again, a plate with no match can be corrected, and when lookups fail or reach a limit the form by hand opens with the
plate filled in. With the lookup off, adding a car starts with that form.
Cars added by hand may have no style, so the customer picks one before marking damage. The request to technicians never includes
the plate.

**Limits.** One visitor can look up 8 cars in 10 minutes and 15 in 24 hours, and all visitors together 50 in 24 hours. Every
try counts, even when the plate can't be read, except a typed plate that is already saved. The 24-hour counts are shared by all servers through `vehicle_lookup_take` in
the database (migration `20261228090000`, needed before `on`), under a scrambled network address. Rows older than a day are
deleted at the next lookup. Change the numbers in `src/server/vehicle/lookup-limit.ts`, and check them against the PlateAPI
plan: 50 a day would use up 200 lookups in four days. If the count can't be kept, no lookup is made. At a limit the customer
chooses their car by hand. The demo has no database, so only the 10-minute limits apply there.

To use another provider, write one more function of the type `PlateLookup` in `src/server/vehicle/identify-http.ts`.

## PlateAPI (checked on its own pages, 2026-12-23)

- Prices before GST: 20 lookups a month free, 200 for $29, 600 for $79, 2,500 for $249. It stops at the limit rather than
  charging more. A plate with no match still counts.
- It gives a year range, not the exact year, and no colour, VIN or registration expiry.
- It keeps a record of each plate looked up for 12 months.
- **Ask before paying:** its terms allow using the data "within your own applications", but say the plans under $249 are for
  "direct, single-business usage" and passing access or raw data to end users needs the $249 plan. Get PlateAPI's
  written answer that showing a customer their own car is fine on the smaller plan.
- **Ask about saving too:** its terms (3 November 2026) say nothing about keeping results, but forbid copying "the vehicle
  database, in whole or in substantial part" and compiling "databases of personal information linked to vehicle
  registrations". PlateAPI itself keeps a found result for up to 3 days. Ask for
  written permission to keep our own lookups for 30 days, or how many days they allow.

## The coloured cars

Each `public/images/quote-car-*.webp` has a `-paint.webp` twin: only the painted panels, in grey, see-through elsewhere.
`car-paint.tsx` swaps those greys for the shades of the customer's colour. A new car picture needs a twin.
