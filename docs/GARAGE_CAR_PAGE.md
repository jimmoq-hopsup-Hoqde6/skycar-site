# The Garage car page

`/garage/vehicles/{id}`: one page per car, from the design Marcel chose on 2026-12-26. The Garage list and the photo page share its look (`garage-frame.css`).

## What it shows
- Car details, the customer's newest photo (or Skycar's drawing in the car's style and colour), kilometres, next service, registration, insurance, recent activity, and tabs for history, reminders, documents, photos and notes.
- Everything is typed in or uploaded by the owner. Skycar checks none of it, so nothing says "active" or "verified". "All good" appears only when at least one date is saved and nothing is due within 30 days or 1,000 km.
- Skycar's own invoices for the car appear under Documents.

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

Database: `20270115090000_garage_car_page.sql` adds `vehicle_details`, `vehicle_entries`, `media_assets.label`, `garage_car_command`, `garage_save_vehicle_document` and `garage_remove_vehicle_file`. It replaces nothing existing. Run it before deploying. It takes the place of the unreleased `vehicle_reminders` in PR 187.
