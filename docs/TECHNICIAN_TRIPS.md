# On the way to a booking

The technician taps a booking under "Your schedule" (`/technician/jobs`), then **I'm on my way** as they leave (D-057).
That one tap makes it their next job, tells the customer, opens Google Maps with the address, and opens the before photos.
Order of a job:

I'm on my way → I've arrived → before photos → Start work → after photos → Complete. Photos are optional for cleaning (D-019).

The booking stays `scheduled` while driving. "I've arrived" is not required before starting work.

| Technician | Customer sees on their booking |
|---|---|
| I'm on my way, with an optional drive time | "is on the way", and the expected time if one was given. One email |
| Pause | "Trip updates are paused", with no time and no reason |
| Carry on driving, with an optional new drive time | "is on the way" again. No second email |
| I've arrived | "has arrived" |
| I'm already here, for someone who forgot to tap | "has arrived". No "on the way" email |
| Start work | The trip disappears |

Rules (owner, 23 December 2026 and 1 January 2027): a pause lasts until the technician carries on, never by itself. Nothing
is shared after arrival. The tap opens the features of the job.

- **Before the tap** the page shows neither the photos nor Start work, only a link to the tap. The database refuses a
  technician's before photos without a trip. Skycar staff who record a job keep the older rule, one hour before.
- **Nobody gets stuck at the door.** "I'm already here" works from the start of the day and has no closing time.
- **One next job at a time.** Saying "on my way", "carry on" or "here" for one job pauses any other, after the page has said so.
  An "on the way" email that hasn't gone out to the paused job's customer is held until the technician carries on with it.
- The tap works on the Adelaide day of the booking, or from four hours before it when that is earlier, and only once Skycar
  holds the payment. "I'm on my way" closes at the end of the booked time.
- Return visits to fix a repair have no trip. Their photos follow D-019.
- The customer's page checks every 30 seconds while it is open. The email needs the settings in
  [NOTIFICATIONS.md](NOTIFICATIONS.md), and is dropped if it is still unsent when the technician arrives or work starts.
- The drive time is what the technician picks. Directions are a plain
  [Maps link](https://developers.google.com/maps/documentation/urls/get-started): no key, no cost.
- API: `GET`/`POST /api/v1/technician/jobs/{id}/trip` and `GET /api/v1/care/journey/{id}/trip`. `arrive` without a trip is
  "I'm already here". Table `care_trips`, command `care_trip_command`, migrations `20270108090000` and `20270224090000`.

## No live map yet

Skycar is a website, and a website stops getting the phone's location once Google Maps is in front. A map would sit frozen
where the technician set off, which may be their home. So no location is asked for or stored.

A true live map needs Skycar as an installed iPhone and Android app that may use location in the background. Rules for it:

- Ask the technician first, and share only between "I'm on my way" and arrival.
- Pause stops sharing at once, until the technician carries on.
- Lost signal shows as paused with the time of the last update, and carries on by itself.
- Keep only the latest position, and delete it on arrival.
