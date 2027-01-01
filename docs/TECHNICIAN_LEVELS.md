# Technician levels

Good work moves a technician up: three levels from finished jobs and ratings (D-048). Off until `TECHNICIAN_LEVELS=on`.

| Level | Finished jobs | Ratings | Average | What it brings |
| --- | --- | --- | --- | --- |
| Skycar Technician | approved by Skycar | | | Jobs that match their work |
| Pro Technician | 10 | 3 | 4.5 | "Pro technician" on their price |
| Top Technician | 50 | 5 | 4.8 | "Top technician" on their price, 24-hour jobs first, one free instant payout a week |

A perk shows only while its own feature is on: `RUSH_SERVICE` and `INSTANT_PAYOUTS`.

## Rules

- **The top level has one rule**, `care_top_technicians()`, with its numbers in `care_rush_settings` ([RUSH_SERVICE.md](RUSH_SERVICE.md)).
  Every top-level perk reads that function. Don't write a second one. The Pro numbers are in `care_level_settings`.
- **Declining a job never counts.** Technicians are independent contractors, so a level must not push them to accept work.
- **Nothing resets.** A level goes down only when the average drops, or a finished job is refunded or has an open problem.
- **The membership never counts.** A level can't be bought.
- A job and a rating count as they do on the technician's profile. Nothing is saved, so a level can't be out of date.
- Customers see nothing at the first level, so a new technician isn't marked down. The order of prices doesn't change.
- The bar starts a little filled: being approved is the first step.

## Where

- `/technician/level`, and a card in the job inbox. The card takes the place of "Become a top technician" from D-047.
- `src/domain/technician/levels.mjs` has the words, the bar and the perks. Add a new perk in `levelPerks()`, with its switch in `livePerks()`.
- Script `20270220090000_care_technician_levels.sql` only adds. It needs `20270213090000`.

## Before switching it on

- The lawyer checks the levels together with the technician contract.
- Supplier discounts are not built: there is no supplier yet.
