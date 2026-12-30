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
- Cars are softly mirrored in the floor. For sample pictures the phone draws the reflection itself from the picture it already has (`src/domain/garage/reflection.mjs`), so nothing more is loaded and the saved picture stays as it came. Carimagery agreed in writing (30 December 2026) to lighting effects and reflections inside the Skycar app; never recolour their pictures. They need a see-through background, 3:2.

## Sample pictures
The customer's own photo comes before any other picture. "Add your own photo" is on every car without one in the Garage list, and after a front scan they can choose "Use this photo in your Garage". It is shrunk in the browser, which also removes where it was taken.

Until the customer adds a photo, the page and the Garage list can show a sample picture of the same make, model and style, labelled "Sample picture, not your own car". Off by default; Skycar's drawing shows instead, and also whenever there is no matching picture. The drawing needs the car's own type and colour: without both, no car is drawn, because a wrong one costs trust. A new car must be given both ("Something else" and "Another colour" are saved as not known); cars saved earlier without them can still be opened and edited.
- **Skycar's own library** (Marcel, 2026-12-30: "save them on our end so we don't rely on the 3rd party"). The app only shows pictures from its private storage (`private-media/car-pictures/`). It never asks the picture company while a customer waits, and nothing about a customer's car leaves Skycar.
- Switch on: run `20270119090000_car_pictures.sql` and `20270204090000_car_picture_library.sql`, add the checked pictures to `car_pictures` (below), then set `CAR_PICTURES`. "on" shows the exact model in white with "Shown in white" when there is no picture in the car's own colour. "same-colour" keeps the coloured drawing then.
- GET `/api/v1/garage/vehicles/{id}/picture`: 200 is the picture, with `X-Skycar-Shown-In: white` when that isn't the car's own colour; 204 means use the drawing. The owner must be signed in.
- **Never a wrong model** (Marcel's rule, 2026-12-30). The pictures are made by AI, so someone looks at each one before it goes into `car_pictures`: being listed there means it was found right. The car's style must match, and more than half of the years its plate gives must fall in that shape.
- **Utes**: the pictures show double cabs, so a new ute is asked for its cab, saved in the variant. Single, extra and unknown cabs keep the drawing. Models only sold with one cab, such as the Falcon ute, aren't asked.
- **To add pictures**: collect and check them outside the app, then add a row each with `look` (shape id and colour in small letters, such as `toyota hilux ute 2015 white`) and `address` (where Carimagery keeps the file; opening it is free and needs no key). The ten-minute job copies 40 at a time into Skycar's storage and fills in `mime_type`. An address that fails is tried again later.
- `popular-cars.ts` lists the shapes: 367 models in 705 shapes. All years of one shape share a picture. The years come from general knowledge, so correct them there. A new shape needs a line there first.
- Never commit the pictures or their addresses: this repository is public, and Carimagery's terms (19 December 2026) forbid offering them as a collection. The terms allow storing and showing them, also "after your subscription ends where they were already published", so publish pictures before closing the account. Only lighting effects and reflections inside the app are agreed; don't recolour or edit the pictures.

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

Database: `20270115090000_garage_car_page.sql` adds `vehicle_details`, `vehicle_entries`, `media_assets.label`, `garage_car_command`, `garage_save_vehicle_document` and `garage_remove_vehicle_file`. `20270119090000_car_pictures.sql` adds `car_pictures`, and `20270204090000_car_picture_library.sql` adds its `address`. None of them replaces anything existing. Run all three before deploying. It takes the place of the unreleased `vehicle_reminders` in PR 187.
