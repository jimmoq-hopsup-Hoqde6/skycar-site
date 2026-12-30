# The Garage car page

`/garage/vehicles/{id}`: one page per car, from the design Marcel chose on 2026-12-26. The Garage list and the photo page share its look (`garage-frame.css`).

## What it shows
- Car details, the customer's newest photo (or Skycar's drawing in the car's style and colour), kilometres, next service, registration, insurance, recent activity, and tabs for history, reminders, documents, photos and notes.
- Everything is typed in or uploaded by the owner. Skycar checks none of it, so nothing says "active" or "verified". "All good" appears only when at least one date is saved and nothing is due within 30 days or 1,000 km.
- Skycar's own invoices for the car appear under Documents.

## The car on Skycar's black
Marcel's wish, 2026-12-30: the car large and free, on our black with a glossy floor, without a room or box around it. The Garage pages use the app's dark look.
- Drawn cars and sample pictures stand on `public/images/glossy-floor.webp`, which is only light on nothing, so it has no edge. `scripts/garage/glossy-floor.py` makes it. The customer's own photo never gets it.
- `scripts/garage/cut-out-cars.py` cuts the drawn cars out of their grey studio (`-side-cut.webp` and `-side-cut-paint.webp`) and prints the numbers for `CARS` in `garage-scene.tsx`. Run it again when a side drawing changes. The quote screens keep the original pictures.
- Only our own drawings are mirrored in the floor. Sample pictures are shown as they came: Carimagery's terms don't mention changing them. They need a see-through background, 3:2.

## Sample pictures
The customer's own photo comes before any other picture. "Add your own photo" is on every car without one in the Garage list, and after a front scan they can choose "Use this photo in your Garage". It is shrunk in the browser, which also removes where it was taken.

Until the customer adds a photo, the page and the Garage list can show a sample picture of the same make, model, style and colour, labelled "Sample picture, not your own car". Off by default; Skycar's drawing shows instead, and also whenever there is no matching picture. The drawing needs the car's own type and colour: without both, no car is drawn, because a wrong one costs trust. A new car must be given both ("Something else" and "Another colour" are saved as not known); cars saved earlier without them can still be opened and edited.
- Switch on: run `20270119090000_car_pictures.sql`, then set `CAR_PICTURES=on` and `CARIMAGERY_KEY`. The privacy page then names Carimagery.
- GET `/api/v1/garage/vehicles/{id}/picture`: 200 is the picture, 202 means it is still being made, 204 means use the drawing. The owner must be signed in.
- Only make, model, body, year and colour are sent, from Skycar's server.
- **Never a wrong model** (Marcel's rule, 2026-12-30: same make, model, colour and style). The pictures are made by AI, so a picture is only shown when its shape and colour are listed in `CHECKED` in `popular-cars.ts`, after someone has looked at it. The car's style must match, and more than half of the years its plate gives must fall in that shape. Everything else keeps the drawing.
- To check: switch on, let the job collect, look at the pictures in `private-media/car-pictures/`, and add each right one to `CHECKED` as its shape id and colour, such as `Toyota Hilux ute 2015 white`.
- Every picture is saved in Skycar's own private storage (`private-media/car-pictures/`) and listed in `car_pictures`, so each look is paid for once. A car with no picture is asked for again after 30 days.
- The ten-minute scheduled job collects popular Australian cars (`popular-cars.ts`: 120 models, 213 shapes in 6 colours, 1,278 pictures), three at a time. All years of one shape share a picture. Those years come from general knowledge, so correct them there.
- At most `CAR_PICTURES_MONTHLY` new pictures per calendar month, 100 when blank, which is Carimagery's free allowance. The collecting leaves 20 for customers' own cars until the month's last three days. Pictures fetched with the same key outside Skycar aren't counted.
- Carimagery's terms (read 2026-12-26) allow storing and commercial use, but not reselling or offering the pictures as a collection. They don't say whether saved pictures that were never shown may be kept after the account closes: get that in writing.
- Not tried with a real key yet: Australian models, right-hand drive and picture quality are unchecked. Another company only needs a new `PictureSource`; empty `car_pictures` and its storage folder when switching.

## Left out on purpose
In the design but not in Skycar yet, so not shown: Skycar+ upgrade, benefits, marketplace, prepare to sell, valuation, messages, search and the customer's name. Reminders show in the app only; nothing is emailed.

## Saving
| Route | Does |
| --- | --- |
| GET `/api/v1/garage/vehicles/{id}/car` | Everything on the page, with the first 20 history events |
| POST `/api/v1/garage/vehicles/{id}/car` | `{command, payload}`: `details`, `odometer`, `service`, `reminder`, `note`, `finish`, `remove` |
| POST `/api/v1/garage/vehicles/{id}/documents` | A PDF or photo up to 4 MB; its name comes in `X-File-Name` |
| GET, DELETE `/api/v1/garage/vehicles/{id}/files/{file}` | Opens or removes a document or car photo |

Writes need `X-Skycar-Account` and the Skycar origin. Entries use the `Idempotency-Key` as their id, so a retry never saves twice. Removing an entry or file removes its history line too; the audit record stays.

Database: `20270115090000_garage_car_page.sql` adds `vehicle_details`, `vehicle_entries`, `media_assets.label`, `garage_car_command`, `garage_save_vehicle_document` and `garage_remove_vehicle_file`. `20270119090000_car_pictures.sql` adds `car_pictures`. Neither replaces anything existing. Run both before deploying. It takes the place of the unreleased `vehicle_reminders` in PR 187.
