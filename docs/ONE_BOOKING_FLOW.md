# One way to book

Every place to book opens the same photo flow: "How can we help?" (`/care/start`), the car, the photos, the area, the contact
details. The Garage and My Jobs used to open an older form that never asked for a photo.

## Where people come from

| From | Opens |
| --- | --- |
| Garage, My Jobs, a business account, "Book car care" on a car | `/care/request/garage`, which goes on to `/care/start`, with `?car=` when a car was chosen |
| "Report damage" on a car | `/care/quote?car=` |
| Sign-in pages, saved technicians, a technician's reviews | `/care/start` |
| An old address of the request form without the steps before it | `/care/start` |
| "Something else" | `/care/other`, as before (docs/OTHER_JOBS.md) |

`?car=` holds the id of a Garage car. The car scan is skipped when that car is in the signed-in customer's Garage. Any other id is
ignored: the customer then picks or scans a car. The number plate is never part of the request text.

The older forms still exist for one case: `VEHICLE_LOOKUP` is off, so there is no car scan to start with.

## Where a Garage booking is saved

As the customer's own request (`care_requests`), not as a guest request. So My Jobs, the car's history, credits and business accounts
work as they always did. The form sends `vehicle_id` to `/api/v1/care/guest-requests` and no email, because the account has one. The
database checks as the customer that the car is theirs. Every step can be repeated with the same key, so a weak signal never saves a
booking twice (docs/WEAK_SIGNAL.md).

If the sign-in ended, or the car has left the Garage, nothing is lost: the form asks for an email and sends an ordinary request.
Bookings without a Garage car stay ordinary requests.

Requests saved before this change don't change, and open as before.

## Database script

Run `20270203090000_care_garage_photo_requests.sql` **before** the website that uses it. The website already in use keeps working
after it. It lets account requests hold up to 36 photos, the AI estimate and the photo checks, which only guest requests could.

- Replaces `care_record_request_photos` and `care_observed_request_photo_count` from 20270201090000. Only the photo limit differs.
- `care_request_estimates` and `care_request_photo_checks` no longer point at guest requests only. Triggers now check that the
  request exists and delete the rows with it.
