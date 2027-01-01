# The technician's Profile page

`/technician/profile` is the fourth button in the technician's bottom bar (D-061). It holds everything about the technician; the job inbox
holds only jobs. On a phone the bar and this page replace the row of links at the top.

On the page: new jobs on or off, news, goals, level, finished jobs by month, job filters, cleaning prices, usual hours, and the settings.

## New jobs on or off

Off means: no new job reaches them, also not when staff send one by hand. Booked jobs, jobs already sent and prices already sent stay. The
rule is in `care_expert_fits_job()` and a trigger on invitations.

The page names everything that stops new jobs (insurance date, membership, photo, filters, hours), with a link to fix it. The job inbox
shows the first of these in one line.

## Updating details

| Detail | When it counts |
| --- | --- |
| Description | At once. It can't hold contact details, as in the chat. |
| Photo | After staff approve it, as before. |
| Full name, business name, ABN, insurance | After staff approve it on `/operations/technicians`. Until then the old ones count. |
| Mobile number | After a code, or after staff call it ([rules](TECHNICIAN_PHONES.md)). |
| Email | Staff only. |

Technicians Skycar added by hand have no application, so they see only their description, business name and insurance date.

## Password and payment details

A new password needs the current one. Every other device is signed out. Someone who doesn't know it uses the emailed link.

"Change my bank details" on the payouts page opens the technician's own Stripe page. It works with instant payouts switched off too.

## Deleting the account

It needs the password and the word DELETE, and is refused while one of these is open: a booked job, a sign-off or problem, a payout, the
7-day guarantee of the last job, or a warranty reserve.

- **Removed:** sign-in, photo, phone number, description, location, Google Calendar link, blocked times, cleaning prices, membership. Prices that can
  still be chosen are taken back.
- **Kept:** jobs, quotes, payments, payouts, invoices, reviews and messages, with name, business name, ABN and insurance.

The database closes the account first. Then the app removes the photo files and the sign-in (`finishClosedAccounts`). If that fails, the
ten-minute job tries again. Supabase keeps an empty sign-in record, so the booking records stay whole. Stripe keeps its own account.

## Questions for the lawyer

1. How long may and must Skycar keep a former technician's records? The privacy page says five years, for tax.
2. Who does a repair under the 2-year warranty once the technician has left?
3. What should the technician contract say about leaving, and about a warranty reserve?

## Release

Run `20270225090000_care_technician_settings.sql` just before the website that uses it. It replaces one function, `care_expert_fits_job()`.
There is no setting to switch on.
