# Goal lists

Customers and technicians each have a short list of goals. Every goal unlocks a badge, and the locked ones show what comes next.
Customers open theirs from My Jobs (`/garage/goals`), technicians from their job inbox (`/technician/goals`).

| Customer goal | Badge | Technician goal | Badge |
| --- | --- | --- | --- |
| Add a car to the Garage | Garage Opener | Profile photo approved | Friendly Face |
| First job finished | First Shine | Usual hours set | Open for Work |
| Rate a technician | Honest Voice | First job finished | First Finish |
| Keep a technician | Trusted Hands | First customer rating | First Review |
| A repair and a clean finished | Inside and Out | 10 jobs | Skycar Ten |
| Five jobs finished | Skycar Regular | 50 jobs | Skycar Silver |
| | | 100 jobs | Skycar Black |

## Rules

- The numbers are counted from the real bookings each time (`goals_customer`, `goals_technician`). Nothing is typed in or saved.
  So a badge can lock again, for example after a refund.
- A job counts by the same rule as "jobs done" on a technician's profile: finished, no open problem, not refunded.
  A booking made without an account counts for the customer once it is in their Garage.
- Any rating counts, whatever the stars. No goal asks for good ratings.
- Badges are private. Customers don't see a technician's badges, and technicians don't see a customer's.
- "New badge" is remembered on the device only.

## Rewards worth money

None are decided, so none are shown. The goals, badges and numbers are in `src/domain/goals/goals.mjs`; a reward would be one more
field there. Money off a booking must use the existing credit (`CREDITS.md`), never a second system. Before paying anything out:

1. Decide the reward and its amount, and tell people only then.
2. Count only jobs the customer has confirmed, and save that a reward was given, so it is given once and a later refund is handled.
3. Ask the lawyer and accountant about contractor status, GST and tax.
