# On the way to a booking

The technician taps a booking under "Your schedule" (`/technician/jobs`), then **Start driving**. That one tap opens
Google Maps with the customer's address and tells the customer. Order of a job:

Start driving → I've arrived → before photos → Start work → after photos → Complete. Photos are optional for cleaning (D-019).

The booking stays `scheduled` while driving. Arriving is not required before starting work.

| Technician | Customer sees on their booking |
|---|---|
| Start driving, with an optional drive time | "is on the way", and the expected time if one was given. One email |
| Pause | "Trip updates are paused", with no time and no reason |
| Carry on driving, with an optional new drive time | "is on the way" again. No second email |
| I've arrived | "has arrived" |
| Start work | The trip disappears |

Rules (owner, 23 December 2026): a pause lasts until the technician carries on, never by itself. Nothing is shared after
arrival.

- Setting off works on the Adelaide day of the booking, until its end time, and only once Skycar holds the payment.
- The customer's page checks every 30 seconds while it is open. The email needs the settings in
  [NOTIFICATIONS.md](NOTIFICATIONS.md), and is dropped if it is still unsent when the technician arrives or work starts.
- The drive time is what the technician picks. Directions are a plain
  [Maps link](https://developers.google.com/maps/documentation/urls/get-started): no key, no cost.
- API: `GET`/`POST /api/v1/technician/jobs/{id}/trip` and `GET /api/v1/care/journey/{id}/trip`. Table `care_trips`,
  command `care_trip_command`, migration `20270108090000`.

## No live map yet

Skycar is a website, and a website stops getting the phone's location once Google Maps is in front. A map would sit frozen
where the technician set off, which may be their home. So no location is asked for or stored.

A true live map needs Skycar as an installed iPhone and Android app that may use location in the background. Rules for it:

- Ask the technician first, and share only between Start driving and arrival.
- Pause stops sharing at once, until the technician carries on.
- Lost signal shows as paused with the time of the last update, and carries on by itself.
- Keep only the latest position, and delete it on arrival.
