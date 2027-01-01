# Rules for technicians

What every technician agrees to: every payment goes through Skycar (D-058), and no inappropriate behaviour (D-064).

- **The words** are only in `src/domain/technician/rules.mjs`. To change them, change the version there too; a unit test checks it.
  Everyone is then asked to agree again.
- **New technicians** tick the box at the end of `/technician/apply`. The agreement is saved just before the application.
- **Existing technicians** see a card on their job page that leads to `/technician/rules`. They still get jobs until they agree.
- **Staff** see who has agreed at `/operations/technicians`.
- **What is saved**: the account, the version, the date and the exact words, in `care_technician_rule_agreements`. It can't be changed from
  the app, and stays when an account is closed.

Nothing pauses or removes an account by itself. Staff decide.

## Before it counts as a contract

The lawyer answers questions 8 and 9 in [CONTRACTORS.md](CONTRACTORS.md). This tick is not the full technician contract.

## Reporting a technician

Every booking with a price on it has "Report your technician" (D-065), before, during and after the job, with or without an account.

- **The technician can't see it.** A report is kept apart from the job: no update, message or email. A unit test checks that nothing on the
  technician's side reads reports, and a database test that the job stays exactly the same.
- **The booking doesn't show it later either**, because a technician may be holding the customer's phone.
- The form says to call 000 first when in danger. Words are optional, except for "Something else". At most five reports a day for a booking.
- It doesn't cancel the booking, hold the payment or pause the technician.
- **Staff** see open reports at the top of `/operations/dashboard` and close them with a note of what they did. No email is sent.

## Pausing a technician

Staff pause a technician from a report on the dashboard, or under "Pause a technician" on `/operations/technicians` (D-066). Only a person
does it. It needs a reason, and it can be undone. Who did it, when and why is kept in `care_technician_pauses`.

- **Stops:** new jobs, also sent by hand. Prices nobody has chosen yet are taken back, and other technicians are asked instead.
- **Doesn't stop:** jobs a customer has already booked. Staff see each one before they confirm, and on the dashboard for as long as the pause
  lasts. They call the customer, and cancel or refund on the job's page. Payouts, reviews and the sign-in stay as they are.
- **The technician** sees "Your account is paused" on their job page, without the reason. So staff call the customer who reported first.
- **Undone:** new jobs start again, and requests that are still open come back. They send those prices again.

## Database

`20270228090000_care_technician_rules.sql`, just before the website that uses it: without it nobody can send an application. It only adds
one table and three functions.

`20270301090000_care_technician_reports.sql`, just before the website that uses it: without it a report can't be sent, and the dashboard
says reports couldn't be checked. It only adds one table and three functions.

`20270301100000_care_technician_pauses.sql` runs after it. It adds one table, six functions and three triggers, and puts one more condition in
`care_expert_can_be_asked()`, in place, so what other scripts changed there stays.
