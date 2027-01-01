# Referrals

A customer shares their code. When a friend who is new to Skycar finishes their first job, the customer gets 250 points on the
customers' reward bar (`GOALS.md`). Nobody gets money off. The friend can get the same by referring someone themselves.

On and off together with the reward bar (`CUSTOMER_REWARD`): without the bar nobody is invited or promised points. The old setting
`REFERRALS` does nothing any more.

## Rules

On 26 December 2026 Marcel agreed to $25 for the customer and $20 for the friend. On 1 January 2027 Marcel dropped both, because they gave
too much money away on small jobs, and chose 250 points for each referral. The rest are defaults Marcel can change.

| Rule | Default |
| --- | --- |
| Smallest job | None. A small cleaning counts too. |
| When it counts | When the friend confirms the finished work, so not for a cancelled booking. |
| Who counts as new | Nobody with an earlier paid booking on the same account, email or phone. A fully refunded one doesn't count. |
| Several bookings | One friend counts once: the first booking they paid for. |
| Only direct | Only for friends who used the customer's own code, never for a friend's friends. |
| Not allowed | Using your own code. Technicians earning from jobs they do themselves. |
| Refunds | If the friend's job is refunded, the points go again. |

The points are in `customer_bonus()` (`20270211100000_customer_rewards.sql`) and in `REFERRAL_POINTS` (`src/domain/care/credit.mjs`).

## What it costs

A dollar spent is one point and the reward takes 2,000, so one referral is an eighth of a reward: about $3 with
postage. Five friends also unlock a second surprise (`GOALS.md`). Skycar's fee on a $90 cleaning is about $11.

## Money given before

- A $20 discount already on a booking stays. Once that job is finished, the customer who referred still gets their $25.
- $25 rewards already earned still come off the next job of $250 or more, one per job, for 12 months. They show on the invite page.

Taking money off is shared with gift vouchers: [CREDITS.md](CREDITS.md).

## How it works

1. `/garage/invite`: a signed-in customer gets a code and link, and sees how many friends count. It is linked from My Jobs, the reward
   bar and a finished booking.
2. `/invite/CODE`: the friend's link. It remembers the code in their browser and starts a request. No account needed.
3. The friend enters the code on their confirmed booking, next to the payment. It doesn't change their price.

## Switching it on

1. Run `20270104080000_care_credits.sql`, `20270105090000_care_referrals.sql`, `20270118090000_care_referral_amounts.sql`,
   `20270211100000_customer_rewards.sql` and `20270212090000_care_referral_points_only.sql`, before the release.
2. Answer the questions in `GOALS.md` first, then set `CUSTOMER_REWARD=on` and redeploy. Customers need sign-up (`FEATURE_ACCOUNTS`) to
   get a code.

Lawyer: may a customer get points for a friend's booking, and is it enough that the friend is told so? Accountant: only the $20 and $25
already given still need an answer on GST.

Not built: an email when a friend counts, and a staff page listing referrals.
