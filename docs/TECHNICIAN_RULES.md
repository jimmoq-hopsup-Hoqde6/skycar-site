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

## Not built: reporting a technician

A customer can report a problem with the *work* once the technician is done, and that first sends the same technician back. There is no
way to report *behaviour*, before, during or after the job, that goes only to Skycar.

## Database

`20270228090000_care_technician_rules.sql`, just before the website that uses it: without it nobody can send an application. It only adds
one table and three functions.
