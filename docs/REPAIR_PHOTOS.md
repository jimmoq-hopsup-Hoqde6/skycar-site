# Past repairs on a technician's profile

Customers see before and after photos of a technician's finished repairs before they book: the newest one on each quote, and
up to 12 on the profile, beside the rating and finished jobs that were already there. The technician's own photo stays hidden
until after booking ([TECHNICIAN_PHOTOS.md](TECHNICIAN_PHOTOS.md)).

## When a repair is shown

All of these, checked every time a picture is opened:

1. **The customer said yes.** Once the job is signed off, their booking asks "Can we show this repair?". Nothing is ticked for
   them, nobody is reminded, and no answer means no.
2. **Skycar staff covered a copy.** At `/operations/technicians` they drag solid boxes over number plates, people, house numbers
   and street signs, pick what was repaired from a list, and tick that they checked both photos. The copy is taken from the
   covered picture, so what is under a box is gone, and so are hidden details such as location.
3. **The job still counts:** finished by that technician, signed off and not refunded. It disappears while a problem is open.

Only repairs are asked about. Photos from cleaning can show what is inside a car.

## Taking it back

"Keep my photos private" on the booking works at any time, even after a refund or with the setting off. The repair leaves the
profile at once and the copies are deleted. A browser that had the picture open may keep it for up to five minutes. Staff can
take a repair down too, under "Shown now".

## What is public

Two pictures, the repaired part and the technician. Never the booking, customer, car, suburb, date or anything a customer typed.
The address holds a random number that leads nowhere else. The original photos stay private.

## Running it

Off until `FEATURE_REPAIR_PHOTOS=true`. Run `20270215090000_care_repair_photos.sql` first; it only adds. The privacy page mentions
it only while it is on. Copies are at `repair-photos/<picture>/` in the private `private-media` bucket.

## Before switching it on for real customers

- The lawyer reads the question to the customer and the privacy page, and confirms the technician contract lets Skycar show
  photos the technician took.

## Not included

- Covering plates automatically. Staff do it by hand, so a person always checks before anything is public.
- Photos from before Skycar. Those customers never said yes here.
- A reminder or reward for saying yes.
