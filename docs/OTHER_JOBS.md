# Quotes for anything that isn't a car

"Something else" on "How can we help?" and on the first page (`/care/other`). For caravans, boats, jet skis, signs, shelves or
anything else to repair or paint. There is no car scan and no AI estimate.

1. The customer says what it is, describes the job and adds one to three photos. At least one is required.
2. They give the area and their contact details, as for any request.
3. Every technician nearby who ticked **Anything that isn't a car** on Job filters gets it and sets their own price.
4. From there it is an ordinary booking: compare quotes, choose, agree on a time in the chat, pay, sign off.

## How it is stored

An ordinary `repair` request without an account. What it is goes in `vehicle`. The one difference is
`care_job_dispatches.needs = {other}`, written before the photos are saved, so a request can't count as received without it.
Changing `service` instead would have meant new rules for quotes, payments, coverage and invoices.

- Technicians who confirmed their kinds of job before this existed must tick the new one themselves.
- "Ask a saved technician first" isn't offered here, because that technician may not do this kind of work.
- Pages that a customer or technician sees after the request say "the work" instead of "your car".
- Invoices say "Repair" and "Car or item".
- The list of finished jobs for the quoting AI includes these jobs with no areas and no estimate, so they don't affect car prices.

Run `20270202090000_care_other_jobs.sql` before the website that uses it. It replaces `care_can_do_job` and
`care_technician_job_types`, and widens the checks on `care_experts.job_types` and `care_job_dispatches.needs`.
