# Sending jobs to technicians

When a customer sends a request, Skycar asks every technician who can do it to quote. Staff no longer
invite them one at a time, but still can.

## Who is asked

A technician is asked only if all of these are true:

- they do that service, in that postcode
- the job is within [the distance they travel](#how-far-they-travel)
- they have confirmed the kinds of job they can do, and this job is one of them
- they have a photo that staff approved ([TECHNICIAN_PHOTOS.md](TECHNICIAN_PHOTOS.md))
- their insurance is current and their login is linked and active
- they have published open hours in the next two weeks that they haven't [blocked](TECHNICIAN_CALENDAR.md)
- they haven't already been asked for this job

A customer who has saved a technician can ask them first, for up to 2 daytime hours: see
[SAVED_TECHNICIANS.md](SAVED_TECHNICIANS.md).

### Kinds of job

Technicians tick these on Job filters, and can change them at any time. Until they confirm, nothing is sent
to them automatically.

| Kind | Asked for |
| --- | --- |
| Scratch and paint repair | scratches; dents, except on the bonnet and roof |
| Paintless dent repair (PDR) | dents, including the bonnet and roof |
| Wheel rim repair | wheel rims |
| Anything that isn’t a car | requests from "Something else" ([OTHER_JOBS.md](OTHER_JOBS.md)) |
| Car cleaning | cleaning requests |

One technician does the whole job, so they need every kind it calls for. This uses the parts the customer
selected on the quote screen. A repair request without any goes to every repair technician in the area. Staff can
still invite anyone by hand.

### How far they travel

On **Job filters** (`/technician/filters`), technicians set a radius with a slider (5 to 100 km, 25 suggested) and their usual
postcode, next to the kinds of job they do. They can change it at any time; jobs they already have stay with them. Until they
choose, every postcode staff approved counts. The radius only narrows those postcodes, so a new area still needs staff.

With **Use my location**, the radius starts from where they are instead. A website can only read a location while it is open, so
it is renewed when they open their jobs or Job filters (at most every ten minutes), and the last one counts for 12 hours. After
that the usual postcode counts again. Only the latest location is stored, rounded to about 100 metres; the scheduled run deletes it
after those 12 hours, and turning it off deletes it at once.

- There is **no travel fee**. Distance only decides who is asked.
- Distances are straight lines between the middles of two postcodes, each placed to about 1 km. The drive is longer.
- Technicians see the distance on each job, from where they start now. Customers see it on each quote ("About 12 km away"), always
  from the usual postcode and never the location, because a changing distance could give away where a technician is.
- Staff can still invite a technician who is further away.

The postcode locations are the same as the [weather's](WEATHER.md). When the service area grows, add the new postcodes to
`care_postcode_points` too. A postcode without a location is matched without a distance.

## What the customer sees

While they wait: see [WAITING.md](WAITING.md).

Cleaning prices set in advance appear as quotes straight away: see [CLEANING_PRICES.md](CLEANING_PRICES.md).

Every quote is shown in one list, the best-rated technicians nearby first (D-044, `src/domain/care/quote-order.mjs`):

- A technician's stars count more with every rating. Someone without ratings counts as 4.5 stars, so a new technician comes
  before a poorly rated one and after a proven good one.
- Every 10 km further away counts like a tenth of a star less, up to 50 km. The lower price breaks a tie.
- Nobody can pay for a better place. A technician the customer saved is still asked first ([SAVED_TECHNICIANS.md](SAVED_TECHNICIANS.md)).

After their trial, technicians need the membership to be sent new jobs, once that rule is switched on: see
[MEMBERSHIP.md](MEMBERSHIP.md).

A 24-hour job goes to top technicians first, for an hour: see [RUSH_SERVICE.md](RUSH_SERVICE.md).

## What happens next

- Each technician gets one email with a link to the job (see [NOTIFICATIONS.md](NOTIFICATIONS.md)), and
  the job shows in their list either way.
- If fewer than three technicians are left, the job stays in line and Skycar tries again every half hour for
  two weeks, so technicians who become available are added. The staff page says so on the job.
- Someone who declined is never asked again for that job.
- A new postcode sends the job to technicians who cover it.
- It stops once the customer picks a quote or cancels.
- A signed-in customer must save a name and phone number before booking.

## Running it

Applied by `20261224100000_care_job_dispatch.sql`; distance by `20270124090000_care_technician_distance.sql` and
the location by `20270126090000_care_technician_job_filters.sql`. Run each before the website that uses it. Requests made before it are never sent out. Existing
technicians must confirm their kinds of job once before they are sent anything.

Waiting jobs are tried again whenever another job is sent, declined or updated, and every ten minutes by the
scheduled call in `vercel.json` (it needs `CRON_SECRET`). This works even while email is off.

`select status, count(*) from care_job_dispatches group by status;` shows what is waiting.
