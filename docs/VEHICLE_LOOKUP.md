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

If the plate can't be read or looked up, the style and colour are still used. Neither the plate nor the photo is saved or
logged. Each lookup logs `vehicle_lookup` with its real waiting times (`photo_ms`, `lookup_ms`).

To use another provider, write one more function of the type `PlateLookup` in `src/server/vehicle/identify-http.ts`.

## PlateAPI (checked on its own pages, 2026-12-23)

- Prices before GST: 20 lookups a month free, 200 for $29, 600 for $79, 2,500 for $249. It stops at the limit rather than
  charging more. A plate with no match still counts.
- It gives a year range, not the exact year, and no colour, VIN or registration expiry.
- It keeps a record of each plate looked up for 12 months.
- **Ask before paying:** its terms allow using the data "within your own applications", but say the plans under $249 are for
  "direct, single-business usage" and passing access or raw data to end users needs the $249 plan. Get PlateAPI's
  written answer that showing a customer their own car is fine on the smaller plan.

## The coloured cars

Each `public/images/quote-car-*.webp` has a `-paint.webp` twin: only the painted panels, in grey, see-through elsewhere.
`car-paint.tsx` swaps those greys for the shades of the customer's colour. A new car picture needs a twin.
