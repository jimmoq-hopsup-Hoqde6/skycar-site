# Technician calendar

At `/technician/availability` a technician sets their usual hours once, then blocks whatever they can't work:
their own jobs, holidays, appointments. This is what Skycar goes by for bookings.

## What a technician can do

- Set usual hours for each day of the week. "Use weekdays, 8 am to 4 pm" fills them in with one tap.
- **Block day**: one tap. **Open again** undoes it, also for a single day in the middle of a holiday.
- **Block a time** on one day, or **Block several days** together.
- See their Skycar jobs, fix visits and the times they have offered customers, next to what is still open.

Blocks sit on top of the usual hours, so changing those hours later never loses a block. All times are Adelaide time.

## What a block changes

| | |
| --- | --- |
| New jobs | Not sent if nothing is open in the next two weeks. Waiting jobs are tried again every half hour, so opening time brings them in. |
| Quoting | A time over a block is refused. |
| A quote already sent | The customer can't choose that time any more. The technician is told. |
| "Next available" on their profile | Skips blocked time and booked fix visits. |
| A booked job | Nothing. The booking stands, and the calendar says so. |

## API

`GET /api/v1/technician/calendar?days=14` (14, 28, 56 or 91) lists each day from today: `works`, `open`, `blocks` and
`jobs`, with Adelaide `HH:MM` times and `24:00` for midnight at the end of the day. No customer details are included.

`POST` to the same address, with `X-Skycar-Account` and a same-origin `Origin`, answers with the updated calendar:

- `{"action":"block","id":"<new uuid>","from":"2027-02-01","to":"2027-02-05","starts":null,"ends":null}` for whole days,
  or one day with `"starts":"10:00","ends":"12:00"`. Repeating an id is safe.
- `{"action":"open","id":"<block>","date":null}` removes a block. A `date` opens only that day of it.

Limits: from today up to 18 months ahead, one year per block, 300 upcoming blocks.

## For other features

- `care_technician_open_gaps(expert, from, to)`: open hours with blocked time taken out. Bookings are not taken out.
- `care_technician_availability_check(expert, starts, ends)`: `AVAILABLE`, `SLOT_UNAVAILABLE` or `AVAILABILITY_REQUIRED`.
- `care_technician_next_available(expert)`: first day with two free hours, bookings taken out.

## Running it

Applied by `20270107090000_care_technician_blocked_times.sql`, before the new screens go live. It needs no settings.
Until it is applied the calendar shows an error, and usual hours work as before.
